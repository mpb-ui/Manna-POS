package id.manna.print;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.awt.Component;
import java.awt.Container;
import java.awt.Robot;
import java.awt.Toolkit;
import java.awt.datatransfer.DataFlavor;
import java.awt.datatransfer.StringSelection;
import java.awt.event.InputEvent;
import java.awt.event.KeyEvent;
import java.awt.image.BufferedImage;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;
import javax.imageio.ImageIO;
import javax.swing.*;

/** Installed runtime smoke with synthetic receipts and an actual desktop clipboard. */
public final class DigitalReceiptUiSmoke {
    private static final String QUEUE = "Printer Kasir (fixture)";
    private static final String COPIED = "Gambar nota berhasil disalin.";
    private static final PrinterSettings NATIVE = new PrinterSettings(1, QUEUE, PrinterSettings.Engine.NATIVE,
        EscPosProfile.Font.A, 80, true, EscPosProfile.J82BT_TEST);

    private DigitalReceiptUiSmoke() {}

    public static void main(String[] args) throws Exception {
        var in = Path.of(args[0]);
        var out = Path.of(args[1]);
        Files.createDirectories(out);
        var lunas = Main.JSON.readTree(in.resolve("nota-lunas.json").toFile());
        var dp = Main.JSON.readTree(in.resolve("bukti-dp.json").toFile());
        for (var sample : List.of("nota-lunas", "bukti-dp", "nota-ulang", "bukti-pelunasan", "bukti-dp-historis", "pajak", "diskon-deposit", "dibatalkan")) {
            var layout = DigitalReceiptRenderer.layout(Main.JSON.readTree(in.resolve(sample + ".json").toFile()));
            ImageIO.write(layout.image(3, DigitalReceiptRenderer.clipboardByteLimit()), "png", out.resolve(sample + "-digital.png").toFile());
        }

        UIManager.setLookAndFeel(UIManager.getSystemLookAndFeelClassName());
        var robot = new Robot();
        var directory = Files.createTempDirectory("manna-digital-smoke-");
        var configPath = directory.resolve("printer-settings.json");
        var config = new LocalPrinterSettings(configPath);
        config.save(NATIVE);
        byte[] originalSettings = Files.readAllBytes(configPath);
        byte[] expectedStream = NativeDocumentRenderer.render(lunas, NATIVE).data();

        try {
            var device = new FixturePrinter();
            var window = open(lunas, config, device);
            try {
                require(mode(window).equals("Digital Preview"), "Digital is the default receipt preview");
                screenshot(window, robot, out.resolve("toolbar-and-digital-lunas.png"));
                copy(window, robot, lunas, false);
                onEdt(() -> selector(window, "preview-mode").setSelectedItem("Thermal Preview"));
                await(() -> find(window, JTextArea.class, view -> view.isShowing() && view.getText().contains("Teks native")) != null);
                screenshot(window, robot, out.resolve("thermal-lunas-window.png"));
                copy(window, robot, lunas, true);
                require(device.writes.get() == 0, "Copy and mode changes cannot send RAW data");
                onEdt(() -> {
                    selector(window, "preview-mode").setSelectedItem("Digital Preview");
                    selector(window, "digital-zoom").setSelectedItem("150%");
                    window.setSize(560, 570);
                });
                copy(window, robot, lunas, false);
                clickPrint(window);
                await(() -> device.writes.get() == 1);
                require(Arrays.equals(expectedStream, device.bytes), "Print from Digital Preview must send the original ESC/POS bytes");
            } finally { onEdt(window::dispose); }

            var thermalDevice = new FixturePrinter();
            var thermalWindow = open(lunas, config, thermalDevice);
            try {
                onEdt(() -> selector(thermalWindow, "preview-mode").setSelectedItem("Thermal Preview"));
                clickPrint(thermalWindow);
                await(() -> thermalDevice.writes.get() == 1);
                require(Arrays.equals(expectedStream, thermalDevice.bytes), "Print from Thermal Preview must send the original ESC/POS bytes");
            } finally { onEdt(thermalWindow::dispose); }
            require(Arrays.equals(originalSettings, Files.readAllBytes(configPath)), "Native settings changed");

            var jasper = new PrinterSettings(1, QUEUE, PrinterSettings.Engine.JASPER, NATIVE.nativeFont(),
                NATIVE.paperWidthMm(), NATIVE.autoCutter(), NATIVE.profile());
            config.save(jasper);
            var jasperDevice = new FixturePrinter();
            var jasperWindow = open(dp, config, jasperDevice);
            try {
                require(mode(jasperWindow).equals("Digital Preview"), "Jasper input also starts in Digital Preview");
                screenshot(jasperWindow, robot, out.resolve("toolbar-and-digital-dp.png"));
                onEdt(() -> selector(jasperWindow, "preview-mode").setSelectedItem("Thermal Preview"));
                await(() -> find(jasperWindow, net.sf.jasperreports.swing.JRViewer.class, JComponent::isShowing) != null);
                copy(jasperWindow, robot, dp, false);
                screenshot(jasperWindow, robot, out.resolve("jasper-thermal-dp.png"));
                require(jasperDevice.writes.get() == 0 && config.load().settings().equals(jasper), "Jasper preview or copy changed the engine");
            } finally { onEdt(jasperWindow::dispose); }

            config.save(NATIVE);
            JsonNode longReceipt = longReceipt(lunas, 50);
            var longPrinter = new FixturePrinter();
            var longWindow = open(longReceipt, config, longPrinter);
            try {
                onEdt(() -> {
                    var scroll = find(longWindow, JScrollPane.class, item -> "digital-scroll".equals(item.getName()));
                    scroll.getVerticalScrollBar().setValue(scroll.getVerticalScrollBar().getMaximum());
                });
                screenshot(longWindow, robot, out.resolve("long-receipt-visible-footer.png"));
                final var image = copy(longWindow, robot, longReceipt, false);
                ImageIO.write(image, "png", out.resolve("receipt-50-items-clipboard.png").toFile());
                require(longPrinter.writes.get() == 0, "Copy cannot submit to Print Spooler");
                require(Arrays.equals(originalSettings, Files.readAllBytes(configPath)), "50-item export changed printer settings");
                Files.writeString(out.resolve("desktop-clipboard.txt"),
                    "Windows AWT system clipboard, actual imageFlavor, button and Ctrl+Shift+C, Digital and Thermal copy.\n"
                    + "50 items scrolled to end, entire RGB image " + image.getWidth() + " × " + image.getHeight() + ".\n"
                    + "Both Preview Modes recorded the same Native RAW stream; printer settings stayed byte-identical.\n");
            } finally { onEdt(longWindow::dispose); }
        } finally {
            Files.deleteIfExists(configPath);
            Files.deleteIfExists(directory);
        }
        System.out.println("Windows UI, actual clipboard image and both Native Print modes passed.");
        System.exit(0);
    }

    static JsonNode longReceipt(JsonNode sample, int count) {
        var data = (ObjectNode) sample.deepCopy();
        data.remove("warning");
        JsonNode original = data.path("items").get(1);
        var items = data.putArray("items");
        for (int index = 1; index <= count; index++) {
            var item = (ObjectNode) original.deepCopy();
            item.put("name", "Produk Uji " + String.format("%02d", index));
            item.put("note", index % 5 == 0 ? "Pemeriksaan cetak\nCatatan baris kedua" : "");
            if (index % 5 != 0) item.remove(List.of("additionalCharges", "details"));
            items.add(item);
        }
        return data;
    }

    private static ThermalViewer open(JsonNode data, LocalPrinterSettings config, FixturePrinter device) throws Exception {
        var transaction = new TransactionPrint(data, config, device);
        var report = transaction.usesNative() ? null : transaction.jasper();
        var result = new ThermalViewer[1];
        onEdt(() -> {
            result[0] = new ThermalViewer(report, transaction, config, device);
            result[0].setDefaultCloseOperation(JFrame.DISPOSE_ON_CLOSE);
            result[0].setVisible(true);
        });
        await(() -> button(result[0], "Salin Gambar") != null && button(result[0], "Salin Gambar").isEnabled());
        return result[0];
    }

    private static BufferedImage copy(ThermalViewer window, Robot robot, JsonNode data, boolean shortcut) throws Exception {
        var clipboard = Toolkit.getDefaultToolkit().getSystemClipboard();
        clipboard.setContents(new StringSelection("clipboard-smoke-fixture"), null);
        if (shortcut) {
            onEdt(window::toFront);
            robot.waitForIdle();
            var p = window.getContentPane().getLocationOnScreen();
            robot.mouseMove(p.x + 9, p.y + 100);
            robot.mousePress(InputEvent.BUTTON1_DOWN_MASK);
            robot.mouseRelease(InputEvent.BUTTON1_DOWN_MASK);
            robot.keyPress(KeyEvent.VK_CONTROL);
            robot.keyPress(KeyEvent.VK_SHIFT);
            robot.keyPress(KeyEvent.VK_C);
            robot.keyRelease(KeyEvent.VK_C);
            robot.keyRelease(KeyEvent.VK_SHIFT);
            robot.keyRelease(KeyEvent.VK_CONTROL);
        } else onEdt(() -> button(window, "Salin Gambar").doClick());
        await(() -> {
            var label = find(window, JLabel.class, item -> "clipboard-feedback".equals(item.getName()));
            return label != null && COPIED.equals(label.getText()) && clipboard.isDataFlavorAvailable(DataFlavor.imageFlavor);
        });
        var image = (BufferedImage) clipboard.getData(DataFlavor.imageFlavor);
        var expected = DigitalReceiptRenderer.layout(data);
        require(image.getWidth() == 1140 && image.getHeight() == expected.height() * 3, "Clipboard must contain the complete 3× receipt");
        require(image.getRGB(0, 0) == 0xffffffff && !image.getColorModel().hasAlpha(), "Clipboard background must be opaque white");
        return image;
    }

    private static String mode(ThermalViewer window) throws Exception {
        var mode = new String[1];
        onEdt(() -> mode[0] = (String) selector(window, "preview-mode").getSelectedItem());
        return mode[0];
    }

    private static void screenshot(ThermalViewer window, Robot robot, Path output) throws Exception {
        robot.waitForIdle();
        robot.delay(240);
        ImageIO.write(robot.createScreenCapture(window.getBounds()), "png", output.toFile());
    }

    private static void clickPrint(ThermalViewer window) throws Exception {
        onEdt(() -> {
            require(button(window, "Print").isEnabled(), "Print button must be available");
            button(window, "Print").doClick();
            button(window, "Print").doClick();
        });
    }

    private static JButton button(ThermalViewer window, String text) {
        return find(window, JButton.class, button -> text.equals(button.getText()) && button.isShowing());
    }

    private static JComboBox<?> selector(ThermalViewer window, String name) {
        return find(window, JComboBox.class, item -> name.equals(item.getName()));
    }

    private static <T extends Component> T find(Component component, Class<T> type, Predicate<T> predicate) {
        if (type.isInstance(component) && predicate.test(type.cast(component))) return type.cast(component);
        if (component instanceof Container parent) {
            for (Component child : parent.getComponents()) {
                T match = find(child, type, predicate);
                if (match != null) return match;
            }
        }
        return null;
    }

    private static void await(BooleanSupplier condition) throws Exception {
        var passed = new boolean[1];
        for (int tick = 0; tick < 200; tick++) {
            onEdt(() -> passed[0] = condition.getAsBoolean());
            if (passed[0]) return;
            Thread.sleep(40);
        }
        throw new IllegalStateException("Expected preview condition was not reached");
    }

    private static void onEdt(Runnable action) throws Exception { SwingUtilities.invokeAndWait(action); }

    private static void require(boolean passed, String reason) {
        if (!passed) throw new IllegalStateException(reason);
    }

    private static final class FixturePrinter implements PrinterBackend {
        private final AtomicInteger writes = new AtomicInteger();
        private byte[] bytes;
        @Override public Queues queues() { return new Queues(List.of(QUEUE), QUEUE); }
        @Override public Submission submit(String queue, byte[] data) {
            require(QUEUE.equals(queue), "Print must use the confirmed printer");
            bytes = data.clone();
            writes.incrementAndGet();
            return new Submission(State.ACCEPTED, 1, "");
        }
    }
}
