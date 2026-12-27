"""Single-user, loopback-only AniQueue server. Python 3.10+, standard library."""
import ctypes
import json
import math
import os
import secrets
import sys
import threading
import time
import webbrowser
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parent
HOST, PORT = "127.0.0.1", 8765
BASE = f"http://{HOST}:{PORT}"
AL, MAL = "al", "mal"
NAMES = {AL: "AniList", MAL: "MyAnimeList"}
OAUTH = {AL: "https://anilist.co/api/v2/oauth/", MAL: "https://myanimelist.net/v1/oauth2/"}
REST = "https://api.myanimelist.net/v2/"
VAULT = Path(os.environ["LOCALAPPDATA"]) / "AniQueue" if os.name == "nt" else None
SESSION = secrets.token_urlsafe(32)
LAUNCH = "/start/" + secrets.token_urlsafe(32)
pending, accounts, warnings = {}, {}, []
locks = {s: threading.RLock() for s in NAMES}
next_call = {s: 0 for s in NAMES}


class Problem(Exception):
    pass


def protect(data, decrypt=False):
    """Encrypt or decrypt under the current Windows user's DPAPI key."""
    class Blob(ctypes.Structure):
        _fields_ = [("size", ctypes.c_uint32), ("data", ctypes.c_void_p)]
    buf = ctypes.create_string_buffer(data)
    inp, out = Blob(len(data), ctypes.addressof(buf)), Blob()
    api = ctypes.windll.crypt32
    fn = api.CryptUnprotectData if decrypt else api.CryptProtectData
    if not fn(ctypes.byref(inp), None, None, None, None, 1, ctypes.byref(out)):
        raise OSError("Windows credential protection failed")
    try:
        return ctypes.string_at(out.data, out.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(out.data))


def persist(site, account=None):
    if not VAULT:
        return
    path = VAULT / (site + ".bin")
    if account and account["remember"]:
        VAULT.mkdir(exist_ok=True, parents=True)
        tmp = path.with_suffix(".new")
        tmp.write_bytes(protect(json.dumps(account).encode()))
        tmp.replace(path)
    else:
        path.unlink(missing_ok=True)


def load_saved():
    if not VAULT:
        return
    for site in NAMES:
        path = VAULT / (site + ".bin")
        if path.exists():
            try:
                accounts[site] = json.loads(protect(path.read_bytes(), True))
            except (OSError, ValueError):
                warnings.append(f"Could not unlock {NAMES[site]}. Connect again.")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def token_error(site, status, payload, form):
    # Keep the raw provider response and all credentials out of notices and URLs.
    refresh = form.get("grant_type") == "refresh_token"
    step = "token refresh" if refresh else "sign-in"
    code = payload.get("error") if isinstance(payload, dict) else None
    detail = " ".join(str(payload.get(k, "")) for k in
                      ("hint", "error_description", "message")).lower() if isinstance(payload, dict) else ""
    known = ("invalid_client", "invalid_grant", "invalid_request", "invalid_scope",
             "unauthorized_client", "unsupported_grant_type", "access_denied", "server_error")
    label = f"HTTP {status}" + (f", {code}" if code in known else "")
    if status >= 500:
        help_text = "The service is having trouble. Try again later."
    elif "redirect" in detail:
        help_text = "Set the registered redirect URL to " + redirect(site) + " and reconnect."
    elif "code_verifier" in detail or "code_challenge" in detail:
        help_text = "The verification code did not match. Start a fresh sign-in in one tab."
    elif code in ("invalid_client", "unauthorized_client") or "client_secret" in detail or status == 401:
        if site == MAL and not form.get("client_secret"):
            help_text = "Check the Client ID. If MAL issued a Client Secret, enter it as well."
        else:
            help_text = "Check that the Client ID and Client Secret belong to the same registered app."
    elif code == "invalid_grant":
        help_text = ("The saved authorization expired or was revoked. Disconnect and reconnect."
                     if refresh else "The authorization code was rejected. Start again in one tab and approve promptly.")
    elif status == 403:
        help_text = "The service denied the token request. Check the app's registration status."
    else:
        help_text = "Check your registered client details and redirect URL, then reconnect."
    return Problem(f"{NAMES[site]} {step} failed ({label}). {help_text}")


def remote(site, url, token=None, form=None, graphql=None, method=None):
    # Called under the per-service lock. Never follow a redirect with credentials.
    headers = {"Accept": "application/json", "User-Agent": "AniQueue/1.1"}
    data = None
    if token:
        headers["Authorization"] = "Bearer " + token
    if form is not None:
        data = urlencode(form).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    if graphql:
        data = json.dumps(graphql).encode()
        headers["Content-Type"] = "application/json"
    delay = next_call[site] - time.monotonic()
    if delay > 4:
        raise Problem(f"Rate limited. Wait {int(delay)+1} seconds and retry.")
    if delay > 0:
        time.sleep(delay)
    next_call[site] = time.monotonic() + (2.1 if site == AL else 1.05)
    try:
        req = Request(url, data, headers, method=method)
        with build_opener(NoRedirect()).open(req, timeout=22) as res:
            result = json.load(res)
    except HTTPError as exc:
        if exc.code == 429:
            retry = exc.headers.get("Retry-After", "")
            seconds = int(retry) if retry.isdigit() else 65
            next_call[site] = time.monotonic() + seconds
            raise Problem(f"Rate limited. Wait {seconds} seconds and retry.")
        if url.endswith("/token"):
            try:
                payload = json.loads(exc.read(16384))
            except (ValueError, OSError):
                payload = {}
            raise token_error(site, exc.code, payload, form or {}) from None
        if exc.code in (401, 403):
            raise Problem("Access denied. Reconnect this account.")
        raise Problem(f"Service returned HTTP {exc.code}. Refresh the list and try again.")
    except (OSError, ValueError):
        raise Problem("No usable response. Check your connection and refresh to verify progress.")
    if url.endswith("/token") and (not isinstance(result, dict) or not result.get("access_token")):
        raise token_error(site, 200, result, form or {})
    if not isinstance(result, dict) or result.get("errors") or result.get("error"):
        raise Problem("Service rejected the request. Refresh the list or reconnect.")
    return result


def gql(token, query, **variables):
    return remote(AL, "https://graphql.anilist.co", token,
                  graphql={"query": query, "variables": variables})["data"]


def redirect(site):
    return BASE + "/callback/" + site


def begin(site, body):
    client = str(body.get("client", "")).strip()
    secret = str(body.get("secret", "")).strip()
    if not client or (site == AL and (not client.isdigit() or not secret)):
        raise Problem("Enter your registered client details.")
    state = secrets.token_urlsafe(32)
    params = dict(client_id=client, redirect_uri=redirect(site), response_type="code", state=state)
    exchange = dict(client_id=client, redirect_uri=redirect(site), grant_type="authorization_code")
    if site == MAL:
        verifier = secrets.token_urlsafe(64)
        params.update(code_challenge=verifier, code_challenge_method="plain")
        exchange.update(code_verifier=verifier)
    if secret:
        exchange.update(client_secret=secret)
    pending[site] = (state, time.monotonic()+600, exchange, bool(VAULT and body.get("remember")))
    return {"url": OAUTH[site] + "authorize?" + urlencode(params)}


def finish(site, args):
    saved = pending.get(site)
    if not saved or not secrets.compare_digest(saved[0], args.get("state", [""])[0]) or saved[1] < time.monotonic():
        raise Problem("Sign-in expired or could not be verified. Start again.")
    _, _, form, remember = pending.pop(site)
    if not args.get("code"):
        raise Problem("Sign-in canceled.")
    form["code"] = args["code"][0]
    auth = remote(site, OAUTH[site]+"token", form=form)
    token = auth["access_token"]
    profile = (gql(token, "query { Viewer { id name } }")["Viewer"] if site == AL
               else remote(MAL, REST + "users/@me", token))
    account = dict(token=token, uid=profile["id"], name=profile["name"], remember=remember,
                   session=secrets.token_hex(16))
    if site == MAL:
        account.update(client=form["client_id"], refresh=auth.get("refresh_token"),
                       expires=time.time()+int(auth.get("expires_in", 0)))
        if form.get("client_secret") and account["refresh"]:
            account["client_secret"] = form["client_secret"]
    persist(site, account)
    accounts[site] = account


def access(site, session):
    a = accounts.get(site)
    if not a or a["session"] != session:
        raise Problem("Account changed. Reload this page.")
    if site == MAL and a.get("refresh") and time.time() >= a["expires"]-90:
        form = dict(grant_type="refresh_token", client_id=a["client"], refresh_token=a["refresh"])
        if a.get("client_secret"):
            form["client_secret"] = a["client_secret"]
        response = remote(MAL, OAUTH[MAL]+"token", form=form)
        a.update(token=response["access_token"], refresh=response.get("refresh_token", a["refresh"]),
                 expires=time.time()+int(response["expires_in"]))
        persist(site, a)
    return a


SCALES = {"POINT_100":100, "POINT_10_DECIMAL":10, "POINT_10":10, "POINT_5":5, "POINT_3":3}

# AniList can default to different scales on Page.mediaList and MediaList(id:).
# Ask for the configured format at every comparison, including the write result.
# Viewer is resolved alongside Page, so use aliases to avoid another API call.
LIST_SCORES = " ".join(f"{fmt}:score(format:{fmt})" for fmt in SCALES)
LIST_QUERY = """query($uid:Int!, $page:Int!) {
  Viewer { mediaListOptions { scoreFormat } }
  Page(page:$page, perPage:50) {
    pageInfo { hasNextPage }
    mediaList(userId:$uid, type:ANIME, status:CURRENT, sort:MEDIA_ID) {
      id progress status SCORE_FIELDS updatedAt
      media { id idMal episodes status title { romaji english native }
        nextAiringEpisode { episode airingAt } }
    }
  }
}""".replace("SCORE_FIELDS", LIST_SCORES)


def watching(site, account):
    token = account["token"]
    entries = {}
    page = 1
    while True:
        before = len(entries)
        if site == AL:
            response = gql(token, LIST_QUERY, uid=account["uid"], page=page)
            scale = response["Viewer"]["mediaListOptions"]["scoreFormat"]
            data = response["Page"]
            for item in data["mediaList"]:
                m = item["media"]
                if not m or item["status"] != "CURRENT":
                    continue
                t = m["title"]
                entries[item["id"]] = dict(id=item["id"], media=m["id"], match=m.get("idMal"),
                    title=t.get("romaji") or t.get("english") or t.get("native"), english=t.get("english"),
                    aliases=list(t.values()), progress=item["progress"], total=m.get("episodes"),
                    release=m.get("status"), updated=item.get("updatedAt"), upcoming=m.get("nextAiringEpisode"),
                    score=item[scale] or 0, scale=scale)
            more = data["pageInfo"]["hasNextPage"]
        else:
            params = urlencode(dict(status="watching", fields="list_status,num_episodes,alternative_titles,status",
                                    nsfw="true", limit=100, offset=(page-1)*100))
            data = remote(MAL, REST+"users/@me/animelist?"+params, token)
            for row in data["data"]:
                m, ls = row["node"], row["list_status"]
                if ls["status"] != "watching":
                    continue
                t = m.get("alternative_titles") or {}
                entries[m["id"]] = dict(id=m["id"], media=m["id"], match=m["id"],
                    title=m["title"] or t.get("en") or t.get("ja"), english=t.get("en"),
                    aliases=[m["title"], t.get("ja"), t.get("en"), *(t.get("synonyms") or [])],
                    progress=ls["num_episodes_watched"], total=m.get("num_episodes") or None,
                    release=m.get("status"), updated=ls.get("updated_at"),
                    score=ls["score"] or 0, scale="POINT_10")
            more = (data.get("paging") or {}).get("next")
        if not more:
            return list(entries.values())
        if len(entries) == before:
            raise Problem("List pagination stalled. Refresh and try again.")
        page += 1


def anilist_link(mal_id, search=None):
    """Resolve a MAL-only title on demand, without sending account information."""
    query = """query($id:Int!) {
      Page(perPage:2) { media(type:ANIME, idMal:$id) { id } }
    }"""
    try:
        with locks[AL]:
            matches = gql(None, query, id=mal_id)["Page"]["media"]
        if len(matches) == 1:
            media_id = matches[0]["id"]
            if type(media_id) is int and 0 < media_id < 2**31:
                return f"https://anilist.co/anime/{media_id}"
    except (Problem, KeyError, TypeError):
        pass
    if search:
        return "https://anilist.co/search/anime?" + urlencode({"search":search[:500]})
    return f"https://myanimelist.net/anime/{mal_id}"


def schedules(site, ids):
    """Public anime IDs only. No account data, access tokens or list fields."""
    if (not isinstance(ids, list) or not 1 <= len(ids) <= 20
            or any(type(i) is not int or not 0 < i < 2**31 for i in ids)):
        raise Problem("Invalid schedule request.")
    field = "id" if site == AL else "idMal"
    query = """query($ids:[Int]) {
      Page(perPage:50) {
        media(type:ANIME, FIELD_in:$ids) {
          id idMal nextAiringEpisode { episode airingAt }
        }
      }
    }""".replace("FIELD", field)
    media = gql(None, query, ids=ids)["Page"]["media"]
    unique = {}
    for item in media:
        key = item.get(field)
        if key in ids:
            unique[key] = item if key not in unique else None
    result, missing = {}, {}
    now = int(time.time())
    for key, item in unique.items():
        if not item:
            continue  # Ambiguous MAL mapping
        upcoming = item.get("nextAiringEpisode")
        if upcoming and upcoming["airingAt"] > now:
            result[key] = {"upcoming":upcoming}
        else:
            missing[key] = item["id"]
    # A show on break may have a past broadcast but no published next date.
    # Restrict history to one entry per show. History is optional.
    pairs = list(missing.items())
    for offset in range(0, len(pairs), 8):
        chunk = pairs[offset:offset+8]
        fields = " ".join(
            f"s{i}:Page(perPage:1){{airingSchedules(mediaId:{int(media_id)},"
            "airingAt_lesser:$cutoff,sort:TIME_DESC){episode airingAt}}"
            for i, (_, media_id) in enumerate(chunk))
        try:
            history = gql(None, "query($cutoff:Int!){"+fields+"}", cutoff=now+1)
            for i,(key,_) in enumerate(chunk):
                events = (history.get(f"s{i}") or {}).get("airingSchedules") or []
                if events:
                    result[key] = {"last":events[0]}
        except (Problem, KeyError, TypeError):
            break
    return result


def update(site, a, body, *, reverting=False):
    key, old, changes = (body.get(k) for k in ("id", "old", "changes"))
    if type(key) is not int or not 0 < key <= 2147483647:
        raise Problem("Invalid entry ID.")
    if not changes or set(changes) - {"progress", "score", "status"} or set(old) != set(changes):
        raise Problem("Invalid fields.")
    restoring = reverting and "status" in changes
    completing = not reverting and "status" in changes
    if restoring and (old["status"] != "completed" or changes["status"] != "watching"):
        raise Problem("Invalid completion history.")
    if completing and (changes["status"] != "completed" or old["status"] != "watching"
                       or "progress" not in changes):
        raise Problem("Completion requires a final episode count.")
    if "progress" in changes:
        n = changes["progress"]
        if type(n) is not int or not 0 <= n <= 2147483647:
            raise Problem("Enter a valid episode number.")
    token = a["token"]
    if site == AL:
        requested = body.get("scale")
        if "score" in changes and requested not in SCALES:
            raise Problem("Refresh the list to check your AniList score format.")
        # Only interpolate known GraphQL enum constants, never raw input.
        fmt = requested if requested in SCALES else "POINT_100"
        score_field = f"score(format:{fmt})"
        data = gql(token, """query($id:Int!) {
           Viewer { mediaListOptions { scoreFormat } }
           MediaList(id:$id) { userId status progress SCORE_FIELD media { episodes type } }
        }""".replace("SCORE_FIELD", score_field), id=key)
        check = data["MediaList"]
        if (not check or check["userId"] != a["uid"] or check["media"]["type"] != "ANIME"
                or check["status"] != ("COMPLETED" if restoring else "CURRENT")):
            raise Problem("The list entry or its status changed. Refresh your list.")
        scale = data["Viewer"]["mediaListOptions"]["scoreFormat"]
        progress, total = check["progress"], check["media"]["episodes"]
    else:
        m = remote(MAL, REST+f"anime/{key}?fields=num_episodes,my_list_status", token)
        check = m.get("my_list_status") or {}
        if check.get("status") != ("completed" if restoring else "watching"):
            raise Problem("The list entry or its status changed. Refresh your list.")
        progress, total = check["num_episodes_watched"], m.get("num_episodes")
        scale = "POINT_10"
    if "progress" in changes and total and changes["progress"] > total:
        raise Problem("Count exceeds the episode total. Refresh.")
    if completing and (not total or changes["progress"] != total):
        raise Problem("Final episode count could not be confirmed. Refresh the list.")
    if not reverting and not completing and total and changes.get("progress") == total and progress != total:
        raise Problem("Episode total changed. Refresh to confirm completion.")
    if "score" in changes:
        if scale != body.get("scale") or scale not in SCALES:
            raise Problem("Scoring scale changed. Refresh first.")
        score = changes["score"]
        factor = 10 if scale == "POINT_10_DECIMAL" else 1
        if (type(score) not in (float, int) or not 0 <= score <= SCALES[scale]
                or not math.isclose(score*factor, round(score*factor), abs_tol=1e-9)):
            raise Problem("Invalid score for this account.")
    current = {"progress":progress, "score":check["score"] or 0, "status":"completed" if restoring else "watching"}
    if reverting and any(current[k] != old[k] for k in old):
        raise Problem("A newer change exists. Nothing was reverted on this service.")
    patch = {k:v for k,v in changes.items() if v != current[k]}
    for k in patch:
        if old[k] != current[k]:
            raise Problem(f"{k.capitalize()} changed to {current[k]} elsewhere. Refresh first.")
    if not patch:
        return {"confirmed":changes}
    before = {k:current[k] for k in patch}
    after = patch.copy()
    if site == AL:
        types = {"progress":"Int!", "score":"Float!", "status":"MediaListStatus!"}
        if "status" in patch:
            patch["status"] = "CURRENT" if restoring else "COMPLETED"
        params = ", ".join(f"${k}:{types[k]}" for k in patch)
        args = ", ".join(f"{k}:${k}" for k in patch)
        query = ("mutation($id:Int!, "+params+") { SaveMediaListEntry(id:$id, "+
                 args+") { progress status "+score_field+" } }")
        saved = gql(token, query, id=key, **patch)["SaveMediaListEntry"]
        actual = {"progress":saved["progress"], "score":saved["score"] or 0}
    else:
        fields = {"progress":"num_watched_episodes", "score":"score", "status":"status"}
        saved = remote(MAL, REST+f"anime/{key}/my_list_status", token,
                       form={fields[k]:v if k=="status" else int(v) for k,v in patch.items()}, method="PATCH")
        actual = {"progress":saved["num_episodes_watched"], "score":saved["score"] or 0}
    actual["status"] = (saved.get("status") or "").lower()
    if actual["status"] == "current":
        actual["status"] = "watching"
    if any(actual[k] != v for k,v in changes.items()):
        raise Problem("Update not confirmed. Refresh to check the service.")
    return {"confirmed":changes, "left":saved.get("status") not in (None, "CURRENT", "watching"),
            "before":before, "after":after}


# Each service's lock serializes its writes and history changes. Only store
# confirmed fields, never a bearer token or the full Watching list.
logs = {}


def history_path(site, a):
    return VAULT / f"history-{site}-{int(a['uid'])}.bin" if VAULT else None


def history(site, a):
    key = (site, a["uid"])
    if key not in logs:
        path = history_path(site, a)
        try:
            logs[key] = json.loads(protect(path.read_bytes(), True)) if path and path.exists() else []
        except (OSError, ValueError):
            raise Problem("Could not unlock local history. No changes sent.")
    return logs[key]


def save_history(site, a, result):
    path = history_path(site, a)
    if path:
        try:
            path.parent.mkdir(exist_ok=True, parents=True)
            tmp = path.with_suffix(".new")
            tmp.write_bytes(protect(json.dumps(history(site, a), ensure_ascii=False).encode()))
            tmp.replace(path)
        except OSError:
            result["warning"] = "Update saved, but History is available only until this server closes."
    return result


def logged_update(site, a, body):
    records = history(site, a)
    group = body.get("group")
    if not isinstance(group, str) or not 1 <= len(group) <= 80:
        raise Problem("Restart AniQueue and reload this page before saving.")
    result = update(site, a, body)
    if not result.get("after"):
        return result
    event = dict(eventId=secrets.token_hex(16), group=group, site=site, id=body["id"],
                 title=str(body.get("title") or "Anime")[:500], scale=body.get("scale"),
                 when=int(time.time()*1000), before=result.pop("before"), after=result.pop("after"))
    for key in ("alId", "malId"):
        value = body.get(key)
        if type(value) is int and 0 < value < 2**31:
            event[key] = value
    for key in ("romaji", "english"):
        value = body.get(key)
        if isinstance(value, str) and value:
            event[key] = value[:500]
    records.insert(0, event)
    result["event"] = event.copy()
    return save_history(site, a, result)


def revert(site, a, event_id):
    records = history(site, a)
    for pos, event in enumerate(records):
        if event["eventId"] != event_id:
            continue
        if event.get("revertedAt"):
            raise Problem("This update was already reverted.")
        if any(not newer.get("revertedAt") and newer["id"] == event["id"]
               and (set(newer["after"]) & set(event["after"]) or "status" in newer["after"])
               for newer in records[:pos]):
            raise Problem("Revert the newer change to this title first.")
        # The client supplies an event ID only. Resolve the values under this
        # account and check them against the live entry before sending a write.
        result = update(site, a, dict(id=event["id"], scale=event["scale"],
                        old=event["after"], changes=event["before"]), reverting=True)
        event["revertedAt"] = int(time.time()*1000)
        result["event"] = event.copy()
        return save_history(site, a, result)
    raise Problem("This change does not belong to the connected account.")


def action(path, body):
    if path == "/api/info":
        return {"sites": {s: {k:a[k] for k in ("name","session","remember")}
                          for s,a in accounts.copy().items()}, "vault":bool(VAULT), "warnings":warnings,
                "malSecretSupported":True, "releaseStatus":True, "schedules":True, "history":True,
                "explicitScores":True, "titleLinks":True}
    site = body.get("site")
    if site not in NAMES:
        raise Problem("Unknown service.")
    if path == "/api/schedules":
        with locks[AL]:
            return {"items": schedules(site, body.get("ids"))}
    with locks[site]:
        if path == "/api/connect":
            return begin(site, body)
        if path == "/api/disconnect":
            persist(site)
            accounts.pop(site, None)
            pending.pop(site, None)
            return {}
        if path == "/api/history":
            a = accounts.get(site)
            if not a or a["session"] != body.get("session"):
                raise Problem("Account changed. Reload this page.")
            return {"events":[row.copy() for row in history(site, a)]}
        a = access(site, body.get("session"))
        if path == "/api/list":
            return {"items": watching(site, a)}
        if path == "/api/update":
            return logged_update(site, a, body)
        if path == "/api/revert":
            return revert(site, a, body.get("eventId"))
        raise Problem("Unknown action.")


FILES = {"/": ("index.html","text/html"), "/style.css":("style.css","text/css"),
         "/app.js":("app.js","text/javascript")}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # The callback URL contains a short-lived code.

    def send(self, data=b"", status=200, mime="text/plain", location=None, cookie=False):
        self.send_response(status)
        self.send_header("Content-Type", mime+"; charset=utf-8")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        if location:
            self.send_header("Location", location)
        if cookie:
            self.send_header("Set-Cookie", f"aniqueue={SESSION}; HttpOnly; SameSite=Lax; Path=/")
        self.end_headers()
        self.wfile.write(data)

    def valid(self):
        jar = SimpleCookie()
        jar.load(self.headers.get("Cookie",""))
        return "aniqueue" in jar and jar["aniqueue"].value == SESSION

    def do_GET(self):
        if self.headers.get("Host") != BASE[7:]:
            return self.send(status=403)
        url = urlsplit(self.path)
        if url.path == LAUNCH:
            return self.send(status=303, location="/", cookie=True)
        if not self.valid():
            return self.send(b"Open the private start link printed in the AniQueue window.", 403)
        if url.path in FILES:
            name, mime = FILES[url.path]
            return self.send((ROOT/name).read_bytes(), mime=mime)
        if url.path.startswith("/anilist/from-mal/"):
            key = url.path.removeprefix("/anilist/from-mal/")
            if not (key.isascii() and key.isdigit() and len(key) <= 10 and 0 < int(key) < 2**31):
                return self.send(status=404)
            search = parse_qs(url.query).get("search", [None])[0]
            return self.send(status=303, location=anilist_link(int(key), search))
        site = url.path.split("/")[-1]
        if site in NAMES and url.path == "/callback/"+site:
            try:
                with locks[site]:
                    finish(site, parse_qs(url.query))
                msg = NAMES[site]+" connected."
            except Problem as e:
                msg = str(e)
            except Exception:
                msg = "Connection failed. Check the client details and local storage."
            return self.send(status=303, location="/?"+urlencode({"notice":msg}))
        self.send(status=404)

    def do_POST(self):
        if (self.headers.get("Host") != BASE[7:] or self.headers.get("Origin") != BASE
                or self.headers.get_content_type() != "application/json" or not self.valid()):
            return self.send(status=403)
        try:
            size = int(self.headers.get("Content-Length",0))
            if not 0 < size <= 16000:
                raise Problem("Invalid request length.")
            result = action(self.path, json.loads(self.rfile.read(size)))
            status = 200
        except Problem as e:
            result, status = {"error":str(e)}, 400
        except Exception:
            result, status = {"error":"Unexpected response or local error. Refresh to check your list."}, 500
        self.send(json.dumps(result).encode(), status, "application/json")


if __name__ == "__main__":
    try:
        server = ThreadingHTTPServer((HOST,PORT), Handler)
    except OSError:
        sys.exit("Port 8765 is busy. Close the previous AniQueue window or the other app using it.")
    load_saved()
    print("AniQueue is running. Keep this window open. Press Ctrl+C to stop.")
    print("Private start link for this session:", BASE+LAUNCH, flush=True)
    if "--no-browser" not in sys.argv:
        webbrowser.open(BASE+LAUNCH)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()

