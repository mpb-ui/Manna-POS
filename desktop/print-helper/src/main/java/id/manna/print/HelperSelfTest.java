package id.manna.print;

import java.awt.Component;
import java.awt.Container;
import java.awt.Robot;
import java.awt.Window;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Predicate;
import javax.imageio.ImageIO;
import javax.swing.JButton;
import javax.swing.JComboBox;
import javax.swing.JDialog;
import javax.swing.JFrame;
import javax.swing.JRadioButton;
import javax.swing.SwingUtilities;
import net.sf.jasperreports.engine.JasperPrint;

/** Installed-app smoke test. Real enumeration is read-only; UI screenshots use a fixture queue. */
final class HelperSelfTest {
    private HelperSelfTest() {}

    static String capture(Path out, JasperPrint invoice) throws Exception {
        int installedQueues = new WindowsRawPrinter().queues().names().size();
        String name = "iware J82BT (fixture)";
        var config = new LocalPrinterSettings(out.resolve("printer-settings-fixture.json"));
        var settings = new PrinterSettings(PrinterSettings.SCHEMA_VERSION, name, PrinterSettings.Engine.NATIVE,
            EscPosProfile.Font.A, 80, false, EscPosProfile.J82BT_TEST);
        config.save(settings);
        config.save(settings);
        if (!config.load().settings().equals(settings)) throw new IllegalStateException("Local settings round-trip failed");
        PrinterBackend fixture = new PrinterBackend() {
            @Override public Queues queues() { return new Queues(List.of(name, "Printer kedua (fixture)"), name); }
            @Override public Submission submit(String queue, byte[] data) { throw new AssertionError("A screenshot must never print"); }
        };
        var page = DiagnosticPrint.nativePage(settings);
        Files.writeString(out.resolve("diagnostic-layout.txt"), String.join("\n", page.lines()));
        ImageIO.write(page.logo(), "png", out.resolve("diagnostic-logo.png").toFile());
        var grandTotal = GrandTotalDiagnostic.build(settings);
        Files.writeString(out.resolve("grand-total-metrics.tsv"), grandTotal.metrics());
        for (var sample : grandTotal.samples()) {
            ImageIO.write(sample.line().bitmap(), "png", out.resolve("grand-total-" + sample.letter() + ".png").toFile());
        }
        var documentKinds = List.of(DiagnosticPrint.Kind.RECEIPT, DiagnosticPrint.Kind.LARGE_RECEIPT,
            DiagnosticPrint.Kind.PAYMENT_DP, DiagnosticPrint.Kind.WORK_ORDER, DiagnosticPrint.Kind.LONG_WORK_ORDER);
        for (var kind : documentKinds) {
            var nativeDocument = NativeDocumentRenderer.render(NativeDocumentFixtures.data(kind), settings);
            String filename = "native-" + kind.name().toLowerCase(java.util.Locale.ROOT).replace('_', '-');
            ImageIO.write(NativeDocumentPreview.image(nativeDocument), "png", out.resolve(filename + ".png").toFile());
            Files.writeString(out.resolve(filename + ".txt"),
                String.join("\n", nativeDocument.lines().stream().map(EscPosEncoder.PreviewLine::text).toList()));
            for (int index = 0; index < nativeDocument.rasters().size(); index++) {
                var raster = nativeDocument.rasters().get(index);
                ImageIO.write(raster.image(), "png", out.resolve(filename + "-bitmap-" + (index + 1) + ".png").toFile());
            }
        }
        net.sf.jasperreports.engine.JasperExportManager.exportReportToPdfFile(
            DiagnosticPrint.jasperComparison(), out.resolve("diagnostic-jasper.pdf").toString());

        var viewer = new AtomicReference<ThermalViewer>();
        var dialog = new AtomicReference<PrinterSettingsDialog>();
        var preview = new AtomicReference<JDialog>();
        try {
            SwingUtilities.invokeAndWait(() -> {
                var frame = new ThermalViewer(invoice, config, fixture);
                viewer.set(frame);
                frame.setDefaultCloseOperation(JFrame.DISPOSE_ON_CLOSE);
                frame.setSize(720, 700);
                frame.setLocationRelativeTo(null);
                frame.setVisible(true);
            });
            var robot = new Robot();
            screenshot(robot, viewer.get(), out.resolve("printer-settings-toolbar.png"));

            SwingUtilities.invokeLater(() -> button(viewer.get(), "Printer Settings").doClick());
            for (int retry = 0; retry < 50; retry++) {
                SwingUtilities.invokeAndWait(() -> {
                    for (Window child : viewer.get().getOwnedWindows()) {
                        if (child instanceof PrinterSettingsDialog settingsDialog && child.isShowing()
                                && button(settingsDialog, "Test Print").isEnabled()) dialog.set(settingsDialog);
                    }
                });
                if (dialog.get() != null) break;
                if (retry == 49) throw new IllegalStateException("Fixture printer did not appear in settings");
                Thread.sleep(100);
            }
            screenshot(robot, dialog.get(), out.resolve("printer-settings.png"));
            captureConfirmation(robot, dialog.get(), preview, out.resolve("diagnostic-preview.png"));
            SwingUtilities.invokeAndWait(() -> {
                JComboBox<?> kind = control(dialog.get(), JComboBox.class,
                    combo -> combo.getItemCount() > 0 && combo.getItemAt(0) == DiagnosticPrint.Kind.CALIBRATION);
                if (kind == null || !kind.isShowing() || kind.getSelectedItem() != DiagnosticPrint.Kind.CALIBRATION) {
                    throw new IllegalStateException("Native calibration should be the initial test");
                }
                control(dialog.get(), JRadioButton.class, radio -> radio.getText().startsWith("JasperReports")).doClick();
                if (kind.isShowing()) throw new IllegalStateException("Test type was shown on JasperReports");
                control(dialog.get(), JRadioButton.class, radio -> radio.getText().equals("Native ESC/POS")).doClick();
                kind.setSelectedItem(DiagnosticPrint.Kind.GRAND_TOTAL);
            });
            screenshot(robot, dialog.get(), out.resolve("printer-settings-grand-total.png"));
            captureConfirmation(robot, dialog.get(), preview, out.resolve("grand-total-preview.png"));
            for (var kind : List.of(DiagnosticPrint.Kind.RECEIPT, DiagnosticPrint.Kind.WORK_ORDER)) {
                SwingUtilities.invokeAndWait(() ->
                    control(dialog.get(), JComboBox.class, combo -> combo.getSelectedItem() instanceof DiagnosticPrint.Kind)
                        .setSelectedItem(kind));
                captureConfirmation(robot, dialog.get(), preview, out.resolve(
                    kind == DiagnosticPrint.Kind.RECEIPT ? "native-receipt-dialog.png" : "native-work-order-dialog.png"));
            }
            if (!config.load().settings().equals(settings)) throw new IllegalStateException("Diagnostic changed saved settings");
        } finally {
            SwingUtilities.invokeAndWait(() -> {
                if (preview.get() != null) preview.get().dispose();
                if (dialog.get() != null) dialog.get().dispose();
                if (viewer.get() != null) viewer.get().dispose();
            });
        }
        return "Winspool loaded; Windows queues enumerated=" + installedQueues + "\n"
            + "Local settings round-trip verified; diagnostic bytes prepared=" + page.data().length
            + "; Grand Total bytes prepared=" + grandTotal.page().data().length
            + "; final native examples=" + documentKinds.size() + "; no physical print submitted";
    }

    private static void captureConfirmation(Robot robot, PrinterSettingsDialog settings,
                                            AtomicReference<JDialog> preview, Path output) throws Exception {
        preview.set(null);
        SwingUtilities.invokeLater(() -> button(settings, "Test Print").doClick());
        for (int retry = 0; retry < 50; retry++) {
            SwingUtilities.invokeAndWait(() -> {
                for (Window child : settings.getOwnedWindows()) {
                    if (child instanceof JDialog candidate && child.isShowing()
                            && candidate.getTitle().equals("Uji Cetak Native ESC/POS")) preview.set(candidate);
                }
            });
            if (preview.get() != null) break;
            if (retry == 49) throw new IllegalStateException("Native confirmation did not open");
            Thread.sleep(100);
        }
        screenshot(robot, preview.get(), output);
        SwingUtilities.invokeAndWait(() -> button(preview.get(), "Kembali").doClick());
    }

    private static JButton button(Component component, String name) {
        return control(component, JButton.class, button -> name.equals(button.getText()));
    }

    private static <T extends Component> T control(Component component, Class<T> type, Predicate<T> matches) {
        if (type.isInstance(component) && matches.test(type.cast(component))) return type.cast(component);
        if (component instanceof Container parent) {
            for (Component child : parent.getComponents()) {
                T found = control(child, type, matches);
                if (found != null) return found;
            }
        }
        return null;
    }

    private static void screenshot(Robot robot, Window window, Path path) throws Exception {
        // Robot runs off the event thread so queued repaint and native events can finish.
        robot.waitForIdle();
        robot.delay(220);
        ImageIO.write(robot.createScreenCapture(window.getBounds()), "png", path.toFile());
    }
}
