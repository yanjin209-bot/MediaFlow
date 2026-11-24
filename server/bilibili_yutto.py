"""Read metadata and streams for one public Bilibili upload using yutto 2.3.1."""
import asyncio
import json
import sys

from yutto.api.ugc_video import get_ugc_video_playurl
from yutto.core.execution import ExecutionScope
from yutto.types import BvId, CId
from yutto.utils.fetcher import Fetcher, create_client, unwrap_fetch_result


async def resolve(bvid, part):
    async with create_client(verify=True) as client:
        scope = ExecutionScope(client)
        response = unwrap_fetch_result(await Fetcher.fetch_json(
            scope, f"https://api.bilibili.com/x/web-interface/view?bvid={bvid}"
        ))
        info = response.get("data")
        if response.get("code") != 0 or not info:
            raise ValueError("Video unavailable")
        pages = info["pages"]
        if not 1 <= part <= len(pages):
            raise ValueError("Video part unavailable")
        page = pages[part - 1]
        video, audio = await get_ugc_video_playurl(scope, BvId(info["bvid"]), CId(str(page["cid"])))
        return {
            "id": info["bvid"],
            "title": info["title"] if len(pages) == 1 else f"{info['title']} - {page['part']}",
            "artist": info.get("owner", {}).get("name"),
            "thumbnail": info.get("pic"),
            "durationSec": page.get("duration"),
            "video": video,
            "audio": [track for track in audio if track["codec"] == "mp4a"],
        }


if __name__ == "__main__":
    print(json.dumps(asyncio.run(resolve(sys.argv[1], int(sys.argv[2])))))
