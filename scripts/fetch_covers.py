import argparse
from functools import partial
from ipaddress import ip_address
import socket
import time
from uuid import UUID

from common import USER_AGENT, api_data, retry_delay, run_rows, update_manga


def request_headers(client, method, target, addresses):
    import httpx

    for address in sorted(set(addresses), key=lambda ip: (ip.version, ip)):
        try:
            with client.stream(method, target.copy_with(host=str(address)),
                               headers={"Host": target.netloc.decode("ascii")},
                               extensions={"sni_hostname": target.raw_host.decode("ascii")}) as response:
                return response
        except httpx.TransportError as error:
            last_error = error
    raise last_error


def probe_status(client, method, url):
    """Pin each connection to a public address, including after redirects."""
    import httpx

    target = httpx.URL(url)
    for _ in range(6):
        if target.scheme not in ("https", "http") or not target.host or target.userinfo:
            raise ValueError("Expected a public cover URL")
        port = target.port or (443 if target.scheme == "https" else 80)
        if port not in (80, 443):
            raise ValueError("Unexpected cover port")
        records = socket.getaddrinfo(target.host, port, type=socket.SOCK_STREAM)
        addresses = [ip_address(record[4][0]) for record in records]
        if any(not ip.is_global or ip.is_multicast or str(ip) == "168.63.129.16" for ip in addresses):
            raise ValueError("Cover resolves to a restricted address")
        for attempt in range(3):
            response = request_headers(client, method, target, addresses)
            status = response.status_code
            if (status == 429 or 500 <= status < 600) and attempt < 2:
                time.sleep(retry_delay(response, attempt))
                continue
            if response.has_redirect_location:
                target = target.join(response.headers["Location"])
                break
            return status
    raise ValueError("Too many cover redirects")


def classify_status(status):
    if 200 <= status < 300:
        return "available"
    if status in (404, 410):
        return "broken"
    return "unknown"


def cover_health(url):
    import httpx

    # Isolate cookies and connections from MangaDex and from other cover hosts.
    with httpx.Client(timeout=5, trust_env=False, limits=httpx.Limits(max_keepalive_connections=0),
                      headers={"User-Agent": f"Mozilla/5.0 (compatible; {USER_AGENT})"}) as probe:
        for method in ("HEAD", "GET"):
            try:
                status = probe_status(probe, method, url)
            except (httpx.InvalidURL, ValueError):
                print("Skipping cover with an invalid or unsupported URL.")
                return "unknown"
            except socket.gaierror as error:
                if method == "GET":
                    return "broken" if error.errno == socket.EAI_NONAME else "unknown"
            except (httpx.HTTPStatusError, httpx.TransportError):
                if method == "GET":
                    return "unknown"
            else:
                health = classify_status(status)
                if health == "available" or method == "GET":
                    return health


def fetch_row(db, client, row, *, refresh_broken, dry_run):
    current = (row["cover_url"] or "").strip()
    if not row["mangadex_id"] or (current and not refresh_broken):
        return
    if current and cover_health(current) != "broken":
        return
    md_id = UUID(row["mangadex_id"])
    manga = api_data(client, f"/manga/{md_id}", {"includes[]": ["cover_art"]})
    for rel in manga["relationships"]:
        filename = (rel.get("attributes") or {}).get("fileName")
        if rel["type"] != "cover_art" or not filename:
            continue
        base = f"https://uploads.mangadex.org/covers/{md_id}/{filename}"
        replacement = base + ".512.jpg"
        if current:
            if replacement == current or cover_health(replacement) != "available":
                replacement = base
                if replacement == current or cover_health(replacement) != "available":
                    print(f"Row {row['id']}: no working replacement")
                    return
        if dry_run:
            print(f"Row {row['id']}: would set cover_url to {replacement}")
        else:
            if current:
                print(f"Row {row['id']}: replacing previous cover URL {current!r}")
            update_manga(db, row, {"cover_url": replacement}, ("cover_url", "mangadex_id"))
        return
    print(f"Row {row['id']}: no MangaDex cover available")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Fill missing cover URLs from MangaDex.")
    parser.add_argument("--refresh-broken", action="store_true", help="Also check existing cover URLs.")
    parser.add_argument("--dry-run", action="store_true", help="Report proposed changes without writing.")
    args = parser.parse_args()
    process = partial(fetch_row, refresh_broken=args.refresh_broken, dry_run=args.dry_run)
    raise SystemExit(run_rows("id,mangadex_id,cover_url", process))
