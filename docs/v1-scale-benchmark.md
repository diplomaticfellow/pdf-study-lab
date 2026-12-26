# Shihab v1 library scale benchmark

Run with `npm run benchmark:library`. The deterministic fixture is generated entirely in memory and is never written to a user's library, IndexedDB or Google Drive.

The benchmark covers 25/100/300/500/1,000 PDF metadata records; mixed 100/500/2,000/5,000/10,000 standalone notes; nested book/note folders; numbered pins; text annotations; symbolic revision marks; ordinary highlights; hashtag sources; graph nodes/edges; global search; graph layout; and library sorting. PDF page counts (100, 500 and 1,400) are metadata only—the harness does not rasterize or render PDF binaries.

The CI output reports per-tier indexing, graph-build, graph-layout, search and sorting time, graph node/edge counts, serialized fixture size, process heap/RSS deltas, and the largest CPU stage.

**What this benchmark does not establish:** browser/React DOM node counts, visual clipping, WebView2 FPS, time-to-interactive, real keystroke latency while Drive sync runs, exact IndexedDB storage overhead, Windows process working set under an 8 GB system budget, PDF rasterization costs, or real Google Drive transfer duration/payload. Those require a Windows WebView2 machine and a real Drive account. The JSON fixture size is only an approximate uncompressed library payload, not the native store size or Drive upload size.

There is no app-enforced numeric ceiling for PDF, note, folder, pin, mark or tag counts. The largest benchmark tier is a tested processing fixture, not a claim that 1,000 PDFs or 10,000 notes are the hard ceiling. Capacity depends on PDF binary size, page dimensions, local disk, memory, graph connectivity and device performance.


The benchmark also records `persistedGraphReopen`, which supplies valid saved positions for every graph node. Shihab now skips force settling when every node is already anchored and limits force updates to movable nodes when only a few nodes are new. This keeps graph reopening from rerunning a full force simulation after the user has already positioned the graph.
