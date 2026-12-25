# Website checker (free edition)

Checks the speed, search and quality basics of web pages. Each page gets a score from 0 to 100, the problems in plain English and how to fix them.

## Done for you: US$70

Prefer not to run it yourself? I check one website (up to 3 pages) and one email domain (SPF, DKIM, DMARC) and send you a PDF report: each problem, why it matters and how to fix it, by priority. One round of revisions to the report text. US$70, one-time.

To ask, [open a request](https://github.com/akilhassane/website-checker-free/issues/new?title=Done-for-you+check). The request is public, so do not put passwords or private details in it. We agree how to pay before any work starts.

## Free edition limits

- **3 pages per run**; further addresses are skipped.
- 5 links tested per page.
- No Lighthouse (PageSpeed) scores.
- Website checks only.

A full edition (no 3-page limit, up to 50 links per page, optional Lighthouse scores, plus an email security checker and a public tender finder) is **planned at $29 and is not on sale yet**.

## Install and run

Needs [Node.js](https://nodejs.org) 22.15 or newer.

```
git clone https://github.com/akilhassane/website-checker-free
cd website-checker-free
npm install
npm start
```

Put your own addresses in `input.json`. Results are saved in `output/` as `results.csv` and `results.json`.

## Sample output

`sample-output/` holds the unedited result of a real run on the three addresses in `input.json`. Pages change, so your scores may differ.

## Good to know

- Reads the HTML the server sends; it does not run JavaScript.
- Scores are this tool's own rules, not Google rankings or Lighthouse scores.
- Opens only the pages you list, links sampled from them, `robots.txt` and `sitemap.xml`. Check sites you own or have a reason to review, and follow their terms.