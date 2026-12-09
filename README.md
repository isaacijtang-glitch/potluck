# Potluck

Split grocery and restaurant bills with roommates and friends. Snap the receipt, everyone taps what's theirs, Potluck does the math.

- Reads receipt photos right in the browser with free text recognition (Tesseract.js). No AI, no uploads, no accounts.
- Receipt rules: lines that start with an item code are products, `/ code` lines with a minus are discounts, a trailing `H` means taxed (HST), reading stops at SUBTOTAL. Lines it can't read clearly are flagged so you can fix them; the total is checked against the printed subtotal.
- Tax is split only between people who had taxed items, in proportion. Tips and fees are split by everyone's share.
- Claim links: share one link in the group chat and everyone taps their items live (free Supabase database, set in `config.js`).

Hosted free on GitHub Pages.
