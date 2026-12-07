# Syren Harbour Bar & Restaurant

Static website (GitHub Pages) for Syren Harbour Bar & Restaurant, 71 Water St, Woods Hole, MA 02543.
Live: https://platinum00001.github.io/syrenharbour.com/

## Things to fill in
- **Hours**: `index.html`, section `#visit` (`<p class="hrs">`). Also update the "open" answer in `js/kb.json`.
- **Opening wording**: hero (`.soon`) and `#contact` say "Opening soon". Change when open.
- **Order Online**: set `ORDER_URL` at the top of `js/site.js` to the public SpotOn ordering link; the hidden hero button appears automatically.
- **Menu**: `#menu` and `js/kb.json` item entries.
- **Custom domain**: add a `CNAME` file containing `syrenharbour.com` and point DNS at GitHub Pages (A records 185.199.108-111.153, or `platinum00001.github.io` CNAME for www); then update canonical/OG/JSON-LD/sitemap URLs.
- `merch.html` is a separate, on-hold page.
