# Font lab ownership contract

The generator owns build.py, the skeleton design, immutable releases, acknowledged.json, and generator entries in progress.jsonl. It acknowledges new inbox publication IDs on its next run. Existing released files must never be overwritten. Design changes require a new version.

The separate publisher may read releases and list/publish via MCP. It must never edit generator source or released binaries. It may append publisher progress entries and append inbox.md (JSON Lines format) only after a live font_list confirms publication and code. Repeated publishing must not append duplicate inbox messages. No credentials, upload grants or raw API responses belong in progress or inbox.

Progress entries use real UTC timestamps and identify actor and state. Missing credentials mean live publishing is unavailable; never fabricate publication success. Local files are original geometric smallcaps designed from integer-grid skeletons, expanded to clockwise round strokes. Version 0.2 increases weight; lowercase maps to reduced smallcaps.

Run `python -m pip install -r fontlab/requirements.txt`, `python fontlab/build.py`, `python fontlab/test_build.py`. Configure private MCP_URL and MCP_KEY, then run `node fontlab/publish.mjs`. Re-run the generator to acknowledge publications. Release coverage is A–Z, a–z, 0–9 and space. This is an original prototype, not a full international text family.
