"""Public posting feeds. Callers supply a board slug, never an endpoint."""

import re
import time
from html import unescape
from typing import Literal
from urllib.parse import urlsplit

import httpx
from pydantic import BaseModel, Field

PAGE_SIZE = 100
MAX_PAGES = 50


class Ingest(BaseModel):
    board: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    provider: Literal["greenhouse", "lever", "ashby"] = "greenhouse"


def fetch(client, url, report):
    for attempt in range(3):
        report["attempts"] += 1
        try:
            response = client.get(url)
            response.raise_for_status()
            result = response.json()
            report["pages"] += 1
            return result
        except (httpx.TransportError, httpx.HTTPStatusError) as exc:
            if isinstance(
                exc, httpx.HTTPStatusError
            ) and exc.response.status_code not in (429, 500, 502, 503, 504):
                raise
            if attempt == 2:
                raise
            time.sleep(2**attempt)


def listing(raw_id, title, url, location, description):
    if type(raw_id) not in (int, str) or not str(raw_id).strip():
        raise ValueError("Missing posting identifier")
    link = urlsplit(url)
    if link.scheme != "https" or not link.hostname or link.username is not None:
        raise ValueError("Invalid posting link")
    return dict(
        source_id=str(raw_id),
        title=title,
        url=url,
        location=location or "",
        description=(description or "")[:80000],
    )


def postings(client, source, report):
    board = source.board
    if source.provider == "lever":
        for page in range(MAX_PAGES):
            batch = fetch(
                client,
                f"https://api.lever.co/v0/postings/{board}?mode=json&skip={page * PAGE_SIZE}&limit={PAGE_SIZE}",
                report,
            )
            if not isinstance(batch, list) or len(batch) > PAGE_SIZE:
                raise ValueError("Unexpected Lever response")
            for job in batch:
                yield listing(
                    job["id"],
                    job["text"],
                    job["hostedUrl"],
                    job.get("categories", {}).get("location"),
                    job.get("descriptionPlain"),
                )
            if len(batch) < PAGE_SIZE:
                return
        raise ValueError("Pagination limit reached")

    greenhouse = source.provider == "greenhouse"
    url = (
        f"https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true"
        if greenhouse
        else f"https://api.ashbyhq.com/posting-api/job-board/{board}"
    )
    batch = fetch(client, url, report)["jobs"]
    if not isinstance(batch, list):
        raise ValueError("Expected a job list")
    for job in batch:
        if greenhouse:
            text = re.sub(r"<[^>]+>", " ", unescape(job.get("content") or ""))
            yield listing(
                job["id"],
                job["title"],
                job["absolute_url"],
                (job.get("location") or {}).get("name"),
                text,
            )
        elif job.get("isListed") is True:
            # Ashby's public contract exposes the posting URL, not a required id.
            path = urlsplit(job["jobUrl"]).path.rstrip("/")
            yield listing(
                path.rsplit("/", 1)[-1],
                job["title"],
                job["jobUrl"],
                job.get("location"),
                job.get("descriptionPlain"),
            )
        elif job.get("isListed") is not False:
            raise ValueError("Missing visibility flag")
