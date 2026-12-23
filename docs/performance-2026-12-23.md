# Performance work, 23 December 2026

All times are milliseconds. "Before" is commit `f9a761c`. "After" is the final build of the branch `t3/performance-ux-convex-efficiency`.

## How it was measured

- Production builds of both versions ran locally in Chromium at 1180x820, with the processor slowed 4 times to resemble a tablet.
- A proxy added the delays seen in production: 213 ms for a dynamic page, 28 ms for a static page, and 64 ms extra on each Convex message.
- The backend was the branch's own Convex deployment with a copy of the development data. The ordering planner also got added history for one location, about 35 orders per day.
- Page and action times are medians, mostly of 4 runs. Differences under about 50 ms are noise.
- The delays are modelled. Nothing was measured in production.

## Actions, from tap to visible answer

| Action | Before | After |
| --- | ---: | ---: |
| Register Waste from a card | 384 | 14 |
| Pin a Waste product | 344 | 7 |
| Tick a product in Prepplan | 350 | 34 |
| Pack a product in Levering | 318 | 27 |
| Switch a feature in Administration | 291 | 12 |
| Add a product to a transfer | 188 | 50 |
| Change Waste category | 33 | 30 |
| Change day in Prepplan | 94 | 104 |

Typing in the Waste search blocked the page for up to 206 ms in an earlier build of this branch, and for 53 ms in the final one. The original was not measured.

## Opening a page from the menu, until its data shows

| Page | First visit before | First visit after | Repeat before | Repeat after |
| --- | ---: | ---: | ---: | ---: |
| Dashboard | 1932 | 1501 | 472 | 487 |
| Waste | 1635 | 320 | 437 | 127 |
| Count | 1252 | 319 | 83 | 72 |
| Finance | 1136 | 746 | 670 | 773 |
| Food safety | 819 | 715 | 74 | 79 |
| Employees | 631 | 359 | 114 | 97 |
| Targets | 628 | 355 | 88 | 98 |
| Staff food | 491 | 213 | 79 | 84 |
| Ordering | 481 | 342 | 58 | 72 |
| Goods receipts | 462 | 167 | 38 | 37 |
| Expenses | 453 | 172 | 67 | 64 |
| Prepplan | 448 | 163 | 154 | 151 |
| Transfers | 364 | 122 | 79 | 72 |
| Invoices | 362 | 99 | 80 | 72 |
| Administration | 361 | 113 | 84 | 87 |
| Median | 491 | 319 | 83 | 84 |

A repeat visit to Finance shows the last figures after 178 ms. The 773 ms is when the refresh from e-conomic ends.

## Loading the app

| | Before | After |
| --- | ---: | ---: |
| Server's first byte | 211 | 86 |
| First paint | 284 | 170 |
| Data shows, new device, median | 2158 | 1516 |
| Data shows, returning device: Waste | 1668 | 991 |
| Data shows, returning device: Count | 1302 | 886 |
| Data shows, returning device: Dashboard | 2313 | 1608 |
| Data shows, returning device: Ordering | 1195 | 874 |
| Data shows, returning device: Prepplan | 1076 | 759 |
| Sign-in request | 15260 | 360 warm, 1000 cold |

The first paint used to be a spinner and is now an outline of the page. Tools that report "first contentful paint" ignore the outline and show a worse number, from 312 to 1256.

## Ordering planner with a realistic history

| | Before | After |
| --- | ---: | ---: |
| History complete | over 60000, still loading | 1750 |
| Queries | 314 | 27 |
| Data received | 14.2 MB | 3.0 MB |

## Convex

The first four rows were measured on a second branch deployment with its own copy of the data.

| | Before | After |
| --- | ---: | ---: |
| Median uncached query, 290 queries | 155 | 66 |
| `shell:getBootContext` | 124 | 26 |
| `count:submitCount`, 165 products | 1460 | 500 |
| Prepplan rerun per tick and screen | 180 documents, 70 kB | 8 documents, 4 kB |
| `ordering:listProducts` | 1000 | 400 |
| `count:listLocationStockPage` | 1050 | 300 |
| `waste:listProductViewStatePage` | 325 | 130 |
| 30-day product widget | failed at the 1 s limit | 1100 |
| 7-day product widget | 472 | 348 |

- A Prepplan tick reads 16 to 19 documents instead of 92 to 95.
- Saving 200 unchanged sales lines reads 252 documents instead of 452.
- A screen with 10-second slides makes 1,440 calls a day instead of 10,080 when nobody has the screens page open (calculated). It sends its current slide with the online signal every minute, and reports every slide only while the page is open.
- A sales sync makes 2 OnlinePOS calls per time window instead of 3 or 4.
- The 30-day widget failed because one location without OnlinePOS made the query read raw sales lines for every location. Each location now uses its own daily totals when they cover the period.

## Checks

- All 129 existing tests pass, and type checking and lint report no errors. No tests were added.
- 23 catalog, stock and ordering queries and 27 dashboard and report queries gave the same answers before and after, except the 30-day widget, which used to fail.
- 82 pages were opened at 1180 pixels, and 17 of them at 390 and 1440 pixels. None scrolled sideways or raised an error.
- These flows ran in a browser: Waste, Prepplan, Levering, transfer, Count area, goods receipt with image, and kiosk account, password and PIN.
- Not run: submitting an expense or a bad delivery, because both send e-mail, and a live OnlinePOS sync.

## Deploying

Deploy Convex before the client. The change adds four indexes and one optional field, and needs no backfill. The old functions remain, so open clients keep working.
