package id.manna.print;

import java.awt.Component;
import java.awt.Container;
import java.awt.Robot;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import javax.imageio.ImageIO;
import javax.swing.JButton;
import javax.swing.JFrame;
import javax.swing.SwingUtilities;
import javax.swing.UIManager;
import net.sf.jasperreports.engine.JRPrintText;

/** QA entry point. Compiled into the standalone staging kit, outside the released application. */
public final class PrintJobSmoke {
    private static final String QUEUE = "Printer Kasir (fixture)";
    private static final String NOTA = "nota-lunas";

    private PrintJobSmoke() {}

    public static void main(String[] args) throws Exception {
        int port = Integer.parseInt(args[1]);
        if (port < 1024 || port > 65535) throw new IllegalArgumentException("Invalid staging port");
        String capability;
        try (var input = new BufferedReader(new InputStreamReader(System.in))) {
            capability = Main.token(input.readLine());
        }
        var client = new PrintJobClient("http://127.0.0.1:" + port);
        var dir = Files.createTempDirectory("manna-native-stage-");
        if (args[0].equals("physical")) {
            UIManager.setLookAndFeel(UIManager.getSystemLookAndFeelClassName());
            if (Main.openPrintJob(client, capability, dir, LocalPrinterSettings.forCurrentUser(), new WindowsRawPrinter()) == null) {
                System.exit(2);
            }
            return;
        }
        var out = Path.of(args[2]);
        Files.createDirectories(out);
        String name = args[3];
        if (!name.matches("[a-z-]+")) throw new IllegalArgumentException("Invalid fixture");
        var config = new LocalPrinterSettings(dir.resolve("printer-settings.json"));
        if (!args[0].equals("jasper")) {
            config.save(new PrinterSettings(1, QUEUE, PrinterSettings.Engine.NATIVE,
                EscPosProfile.Font.A, 80, true, EscPosProfile.J82BT_TEST));
        }
        var mock = new MockPrinter();
        if (List.of("native", "jasper", "fallback").contains(args[0])) {
            capture(client, capability, dir, config, mock, out, name, args[0]);
        } else {
            var data = client.claim(capability);
            boolean spk = name.equals("spk");
            require(data.path("kind").asText().equals(spk ? "work-order" : name.startsWith("bukti") ? "payment" : "invoice"),
                "Unexpected print payload");
            var transaction = new TransactionPrint(data, config, mock);
            var nativeDocument = transaction.nativeDocument();
            require(nativeDocument != null, "Native document was not rendered: " + transaction.nativeError());
            var jasper = transaction.jasper();
            String jasperText = String.join("\n", jasper.getPages().get(0).getElements().stream()
                .filter(JRPrintText.class::isInstance).map(JRPrintText.class::cast).map(JRPrintText::getFullText).toList());
            var nativeText = String.join("\n", nativeDocument.lines().stream().map(EscPosEncoder.PreviewLine::text).toList());
            require(!nativeText.contains("DOKUMEN UJI") && !jasperText.contains("DOKUMEN UJI"), "Diagnostic data reached a transaction");
            require(nativeText.contains(data.path("code").asText()) && jasperText.contains(data.path("code").asText()), "Invoice code missing");
            if (spk) {
                require(nativeText.contains("WORK ORDER") && jasperText.contains("WORK ORDER"), "Missing work order header");
                require(!nativeText.contains("Rp") && !jasperText.contains("Rp"), "Financial data in work order");
                require(nativeText.contains("Jaga sisi cetak") && jasperText.contains("Jaga sisi cetak"), "Missing work order notes");
            } else {
                for (var row : data.path("rows")) {
                    String value = row.path("value").asText().replace('\u00a0', ' ');
                    String label = row.path("label").asText();
                    require(jasperText.replace('\u00a0', ' ').contains(value), "Missing Jasper amount: " + label);
                    require(row.path("style").asText().equals("grand") || nativeText.contains(value),
                        "Missing native amount: " + label);
                }
                verifyReceipt(name, data, nativeDocument, nativeText);
            }
            require(mock.writes.get() == 0, "Preview submitted bytes");
            require(transaction.submit().state() == PrinterBackend.State.ACCEPTED, "Mock submission failed");
            require(mock.writes.get() == 1 && java.util.Arrays.equals(mock.data, nativeDocument.data()), "Unexpected RAW stream");
            require(transaction.submit().state() == PrinterBackend.State.NOT_SENT, "Duplicate click reached the spooler");
            if (args[0].equals("compare")) {
                Files.write(out.resolve(name + ".json"), Main.JSON.writeValueAsBytes(data));
                Files.write(out.resolve(name + ".escpos"), mock.data);
            }
            Files.writeString(out.resolve(name + ".txt"), "Print Job API → Native preview bytes → 1 mock RAW submission. "
                + "Jasper generated from the same payload. " + mock.data.length + " bytes.\n");
        }
        System.exit(0);
    }

    private static void verifyReceipt(String name, com.fasterxml.jackson.databind.JsonNode data,
                                      NativeDocumentRenderer.Document document, String text) throws Exception {
        var rows = data.path("rows");
        var grand = rows.findValuesAsText("label").indexOf("Grand Total");
        var label = rows.get(grand).path("label").asText();
        String total = rows.get(grand).path("value").asText();
        var expectedTotal = HybridBitmapText.load().total(document.profile(), 3, label, total).bitmap();
        require(expectedTotal != null && equalPixels(expectedTotal, document.rasters().get(1).image()), "Grand Total raster differs");
        String status = data.path("status").asText();
        if (name.startsWith("bukti-dp")) {
            require(status.equals("Belum Lunas") && text.contains("Rp 500.000") && text.contains("Rp 750.000"), "Incorrect DP");
            require(!text.contains("Sudah Bayar"), "First payment has a previous payment");
        }
        if (name.equals(NOTA)) {
            require(total.replace('\u00a0', ' ').equals("Rp 1.250.000"), "Unexpected reference fixture total");
            for (String amount : List.of("864.000", "360.000", "6.000", "20.000")) {
                require(text.contains(amount), "Reference line missing: " + amount);
            }
        }
        if (name.equals("dibatalkan")) require(text.contains("PESANAN DIBATALKAN"), "Cancellation marker missing");
        if (status.equals("Lunas") || status.equals("Belum Lunas")) {
            require(equalPixels(HybridBitmapText.load().leftAligned(document.profile(), status), document.rasters().get(2).image()),
                "Payment status raster differs");
        }
    }

    private static boolean equalPixels(java.awt.image.BufferedImage a, java.awt.image.BufferedImage b) {
        int w = a.getWidth(), h = a.getHeight();
        return w == b.getWidth() && h == b.getHeight() && java.util.Arrays.equals(a.getRGB(0, 0, w, h, null, 0, w),
            b.getRGB(0, 0, w, h, null, 0, w));
    }

    private static void capture(PrintJobClient client, String token, Path dir, LocalPrinterSettings config,
                                MockPrinter mock, Path out, String name, String engine) throws Exception {
        boolean nativeMode = !engine.equals("jasper");
        boolean fallback = engine.equals("fallback");
        mock.missingQueue = fallback;
        UIManager.setLookAndFeel(UIManager.getSystemLookAndFeelClassName());
        ThermalViewer window = Main.openPrintJob(client, token, dir, config, mock);
        require(window != null && window.getTitle().startsWith(nativeMode ? "Native ESC/POS" : "JasperViewer"),
            "Wrong transactional preview");
        try {
            SwingUtilities.invokeAndWait(() -> window.setDefaultCloseOperation(JFrame.DISPOSE_ON_CLOSE));
            var robot = new Robot();
            if (!name.equals("native-spk")) {
                await(() -> {
                    JButton copy = button(window, "Salin Gambar");
                    return copy != null && copy.isEnabled();
                });
            }
            robot.waitForIdle();
            robot.delay(220);
            ImageIO.write(robot.createScreenCapture(window.getBounds()), "png", out.resolve(name + "-preview.png").toFile());
            require(mock.writes.get() == 0, "Opening the preview submitted bytes");
            if (nativeMode) {
                SwingUtilities.invokeAndWait(() -> {
                    JButton print = button(window, "Print");
                    require(print != null && print.isEnabled(), "Print button missing");
                    print.doClick();
                    print.doClick();
                });
                if (fallback) {
                    await(() -> {
                        JButton action = button(window, "Buka di JasperReports");
                        return action != null && action.isVisible();
                    });
                    SwingUtilities.invokeAndWait(() -> button(window, "Buka di JasperReports").doClick());
                    await(() -> window.getTitle().startsWith("JasperViewer"));
                    robot.waitForIdle();
                    robot.delay(220);
                    ImageIO.write(robot.createScreenCapture(window.getBounds()), "png", out.resolve(name + "-jasper.png").toFile());
                    require(mock.writes.get() == 0, "Fallback attempted RAW on a different queue");
                } else {
                    for (int attempt = 0; attempt < 50 && mock.writes.get() == 0; attempt++) Thread.sleep(50);
                    require(mock.writes.get() == 1, "Preview click did not submit exactly once");
                }
            }
        } finally { SwingUtilities.invokeAndWait(window::dispose); }
    }

    private static void await(java.util.function.BooleanSupplier condition) throws Exception {
        boolean[] ready = new boolean[1];
        for (int attempt = 0; attempt < 100; attempt++) {
            SwingUtilities.invokeAndWait(() -> ready[0] = condition.getAsBoolean());
            if (ready[0]) return;
            Thread.sleep(50);
        }
        throw new IllegalStateException("The expected print preview action did not appear");
    }

    private static JButton button(Component component, String label) {
        if (component instanceof JButton button && label.equals(button.getText())) return button;
        if (component instanceof Container parent) {
            for (var child : parent.getComponents()) {
                JButton button = button(child, label);
                if (button != null) return button;
            }
        }
        return null;
    }

    private static void require(boolean condition, String error) {
        if (!condition) throw new IllegalStateException(error);
    }

    private static final class MockPrinter implements PrinterBackend {
        private final AtomicInteger writes = new AtomicInteger();
        private byte[] data;
        private boolean missingQueue;
        @Override public Queues queues() {
            return new Queues(missingQueue ? List.of("Windows Default") : List.of(QUEUE, "Windows Default"), "Windows Default");
        }
        @Override public Submission submit(String queue, byte[] data) {
            require(QUEUE.equals(queue), "Incorrect queue");
            this.data = data;
            writes.incrementAndGet();
            return new Submission(State.ACCEPTED, 1, "");
        }
    }
}
