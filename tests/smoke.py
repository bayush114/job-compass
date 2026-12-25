"""Run only against a disposable, empty local instance."""

import json
import os
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen

origin = "http://127.0.0.1:8000"
headers = {
    "Authorization": "Bearer " + os.environ["APP_TOKEN"],
    "Content-Type": "application/json",
}
fixture = {"company": "Example Studio", "title": "Synthetic Test Engineer"}


def jobs(data=None):
    request = Request(
        origin + "/api/jobs",
        headers=headers,
        data=json.dumps(data).encode() if data else None,
    )
    with urlopen(request, timeout=10) as response:
        return json.load(response)


if __name__ == "__main__":
    with urlopen(origin, timeout=10) as page:
        assert b"Job Compass" in page.read()
    try:
        urlopen(origin + "/api/jobs", timeout=10)
    except HTTPError as e:
        assert e.code == 401
    else:
        raise AssertionError("Unauthenticated request unexpectedly succeeded")
    if sys.argv[1] == "create":
        assert jobs() == []
        assert jobs(fixture)["version"] == 1
    else:
        assert sys.argv[1] == "verify"
    (saved,) = jobs()
    assert all(saved[k] == v for k, v in fixture.items())
    print("UI, auth and persisted job verified")
