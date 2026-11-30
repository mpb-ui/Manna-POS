# POS catalog controls

- **Print A3+** opens the paper catalog directly. **Sticker A3+** has its own
  category alongside it. Add/Edit Product uses the category for both the catalog
  and sheet calculator. Category renaming keeps the category key.
- **Tampilkan di Sering Dipilih** is independent from **Tampilkan di Home** and
  Campaign. At most four non-archived products can be selected per A3 category,
  including inactive selections. Only active products appear in POS. The editor
  displays the count and disables an unchecked toggle when the category is full.
  The backend checks again inside the same transaction, including concurrent
  saves, category changes and reactivation. Archiving a product frees its slot.
- Initial shortcuts retain one representative product of each previously hardcoded
  paper/sticker family. The initialization runs once, adds presentation fields,
  and does not change SKU identities, prices, stock, or historical order items.
  Disabling every shortcut stays disabled. The catalog upgrade moves items
  assigned to the former Sticker tab to the existing Sticker A3+ category. It
  leaves unclassified Print A3+ products in Print A3+.
- New products are individual dropdown choices. Existing paper/sticker families
  keep their variant and print-side configuration after the catalog upgrade.
  Moving a product through the product editor to another category clears its old
  family metadata. Historical orders keep the recorded categories.
- POS uses one global product search across categories, including name, category,
  SKU and barcode. ATK group tabs and quantity controls remain available. Stempel,
  Akrilik and ATK no longer render their former local search input.
- Category headings use the Home heading's shared typography on desktop/mobile.
  A3 dropdown and Konfigurasi button have a 12 px gap.
- Produk Jadi uses the source-material picker's dialog style and A–Z ordering,
  without a search field. The underlying select/change contract is preserved;
  selecting an item opens its configurator. Material-source pickers retain search.
  The picker supports arrows, Enter, Escape, outside click, and mobile scrolling.
  It closes if its source control is removed, including during logout/re-render.

Validation covers API persistence, concurrent fourth/fifth selections, category
renames, legacy assignments and historical orders/inventory. Browser QA checks
both A3 catalogs, category editing, finishing selection and the POS configurator.
