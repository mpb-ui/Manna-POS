# Manna Print Helper 1.0.10

On-demand Windows 11 x64 protocol handler for Manna POS. Bundles Java 17,
JasperReports 7.0.8, JasperViewer, IBM Plex Sans, Roboto Mono and the supplied Manna logo.
No always-on service, local HTTP listener, database login or browser cookie.

## User installation

For the 1.0.10 acceptance test, use the Windows x64 installer and the separate
staging kit from the same verified GitHub Actions run. The stable POS download
continues to use the published installer during this test. Extract the installer
ZIP and run `Install.cmd` on the cashier's Windows account. Close existing
Helper windows before upgrading. Installation registers `mannaprint://` under
HKCU and replaces the app files under `%LOCALAPPDATA%\MannaPrintHelper\app`.
The installer preserves the versioned printer settings beside the app folder.

POS buttons issue a short-lived, one-use print capability. The Helper claims
the structured document over HTTPS from the fixed Manna POS origin. The
selected engine controls the Print action. Customer receipts default to the
bundled IBM Plex Sans Digital Preview, with Thermal Preview available in the same
window. **Salin Gambar** and Ctrl+Shift+C always copy the full digital receipt to
the Windows clipboard at 3× when it fits the image budget.
[Digital Preview and acceptance guide](../../docs/digital-receipt-preview.md)

- JasperReports opens JasperViewer and uses the Windows Print Dialog with
  Roboto Mono. It is the initial engine on a fresh install and the safe default
  if local settings cannot be read.
- Native ESC/POS uses the saved queue, calibration, Font A or B and cutter
  selection for transaction previews. The Print button sends the same encoded
  document to the confirmed queue through Windows RAW. The browser receives
  `opened` after the preview opens. Physical output is checked at the printer.

A Native ESC/POS selection saved during diagnostics now also applies to
transactions. Check Printer Settings before printing. Reopen a document after
saving different settings. See the [activation and rollback guide](../../docs/native-escpos-activation.md)
for the staging workflow and release gate.

The document model is an explicit server projection, with financial fields
omitted for Work Order. Payment proofs use transaction-time snapshots and all
invoice items. `public/thermal-documents.js` shares item specifications with the
existing browser fallback. Native text is literal text, never report expressions,
HTML, arbitrary external resource URLs or deserialized user-supplied objects.

Page height is measured with bundled font metrics, after wrapping product names,
quantities, descriptions, notes, totals and footer. The maximum supported single
page is 14,000 points; excessive input produces an error instead of clipping.
Physical roll length/cutter behavior still depends on the installed driver.

## Build and verification

Requires Python 3.12, `fonttools[woff]==4.61.1`, Maven 3.9+ and JDK 17.

```
python desktop/print-helper/build-resources.py
mvn -B -f desktop/print-helper/pom.xml verify
```

`build-resources.py` instantiates Medium, SemiBold, and Bold as static JVM TTF
resources from the same official Roboto Mono variable font used by the browser.
Compiled binaries and generated font resources remain under ignored `target/`.

Headless rendering smoke test:

```
java -Djava.awt.headless=true -jar desktop/print-helper/target/manna-print-helper.jar --render-test document.json output-prefix
```

On Windows, the GitHub workflow builds a `jpackage --type app-image`, includes
its Java runtime, tests per-user protocol installation and opens a native
JasperViewer using `--self-test output-folder`. Dummy self-test PDF, JRPRINT and
screenshot are retained as CI artifacts. An approved, manually dispatched build
on `main` can publish the tested ZIP and SHA256 checksum as a tagged release.

`--self-test` and `--render-test` are developer command-line modes. Incoming
protocol invocations accept exactly one fixed-scheme URI containing a 43-character
opaque token; they cannot choose a server, file path, command or executable.

## Temporary files and errors

Temporary JRPRINT files are in `%LOCALAPPDATA%\MannaPrintHelper\documents`.
Files older than 24 hours are pruned on later invocations. Save permanent copies
elsewhere using JasperViewer. Closing a preview exits that on-demand process.
Job acknowledgements mean the viewer opened, not that paper was printed.
Server restarts discard pending jobs; clicking print again creates a new job.

## Third-party components

- JasperReports: https://github.com/Jaspersoft/jasperreports — license notices
  remain in its unmodified dependency JARs.
- Eclipse Temurin/OpenJDK: bundled runtime includes its license/legal files.
- The Roboto Mono SIL OFL is included with the JAR and beside the Windows installer.
- Other Java dependencies: license notices remain inside their JARs.

## 1.0.1 protocol correction

Protocol input is parsed as a URI rather than matched as one exact string. The
empty path and `/`, case-equivalent scheme/host, and percent-encoded unreserved
capability characters resolve to the same fixed action. Extra query parameters,
fragments, other paths/hosts, ports and malformed tokens remain rejected. Error
messages include a non-sensitive diagnostic code and helper version. CI now
launches the installed handler through Windows ShellExecute for both valid forms
and an invalid request, in addition to the direct JasperViewer self-test.

## 1.0.2 thermal printing correction

Grand Total uses bold black text on white in both browser and native receipts.
The native preview retains the official JRViewer/toolbar, with its Print action
using a driver-aware Graphics2D print adapter. After the printer dialog, it
validates the measured 80 mm roll page against the selected driver, scales down
to its imageable width, and offsets content inside the actual printable margins.
It never enlarges the receipt. If a driver caps roll length, consecutive slices
include the rest of the document instead of clipping it or restarting the header.
There is one submission per Print click and no application-level retry. Native
self-tests cover both invoice and Work Order previews; automated printer tests
use nonzero margins, narrower drivers, long receipts, cancellation and failure.
Physical output still needs a test on the cashier's iWare J82BT after reinstall.

## 1.0.3 hybrid receipt

New Helpers opt in to `receiptLayout: 2` during claim. See
[schema compatibility and rollout](../../docs/print-helper.md) and
[thermal printing](../../docs/thermal-printing.md) for the snapshot rules,
font source, simulated driver scaling and physical verification.

## 1.0.4 Work Order layout

Work Orders use a full-width product layout with a prominent customer name,
right-aligned quantity, bold deadline metadata and measured production notes.
The server continues sending schema 1 with `name`, `quantity`, `details`, and
`note`. Older installed Helpers can print the production details through their
existing layout. Install the 1.0.4 Windows package to use the new Jasper layout.

## 1.0.5 Native ESC/POS Phase 1

Open Manna Print Helper from Windows Start or use Printer Settings beside
Print in JasperViewer. Configure the Windows queue, native font, 80 mm
profile and cutter for local Test Print. The preview and Windows spooler status
are diagnostic. Confirm compatibility and typography on the cashier's paper.
Transaction Print continues through JasperViewer and the Windows Print Dialog.

The x64 installer includes JNA and preserves
`%LOCALAPPDATA%\MannaPrintHelper\printer-settings.json` during upgrades.
See the [audit, physical test and Phase 2 gate](../../docs/native-escpos-phase-1.md).
