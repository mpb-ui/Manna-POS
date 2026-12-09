package id.manna.print;

import java.awt.BorderLayout;
import java.awt.Dimension;
import java.awt.Font;
import java.awt.image.BufferedImage;
import java.awt.print.PrinterJob;
import java.io.IOException;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.imageio.ImageIO;
import javax.swing.BorderFactory;
import javax.swing.ImageIcon;
import javax.swing.JLabel;
import javax.swing.JPanel;
import javax.swing.JScrollPane;
import javax.swing.JTextArea;
import net.sf.jasperreports.engine.JasperPrint;

import static id.manna.print.EscPosEncoder.Align.*;
import static id.manna.print.EscPosEncoder.Style.*;
import static id.manna.print.PrinterBackend.State.*;

/** Synthetic local diagnostics and the shared monochrome logo. */
final class DiagnosticPrint {
    private static final String TITLE = "MANNA PRINT - UJI FONT NATIVE";
    private static final String PRODUCT_1 = "Print A3+ AP150";
    private static final String PRODUCT_2 = "Bolpen Snowman V5 Biru";
    private static final String LONG_PRODUCT = "Sticker A3+ White Matte untuk Label Produk dengan Nama Panjang";
    private static final String LETTERS = "O0 I1 lL 5S 8B";
    private static final String NUMBERS = "0123456789";
    private static final String LARGE_AMOUNT = "Rp 1.250.000";
    private static final String CHARACTERS = "Rp  ×  m²  −  é  °";
    private static final String PRICE_1 = "11.000", QTY_1 = "10 lbr", SUBTOTAL_1 = "110.000";
    private static final String PRICE_2 = "175.000", QTY_2 = "2 pcs", SUBTOTAL_2 = "350.000";
    private static final String TOTAL = "Rp 460.000";
    private static final String SLOGAN = "Print apa saja, di Manna aja!";
    private final PrinterBackend backend;
    private final AtomicBoolean submitting = new AtomicBoolean();

    enum Kind {
        CALIBRATION("Native Font & Kalibrasi"),
        GRAND_TOTAL("Grand Total — Font Size"),
        RECEIPT("Nota Penjualan — Layout Final"),
        LARGE_RECEIPT("Nota Penjualan — Nominal Besar"),
        PAYMENT_DP("Bukti Pembayaran — DP / Belum Lunas"),
        WORK_ORDER("Work Order — Layout Final"),
        LONG_WORK_ORDER("Work Order — Nama Panjang");

        private final String label;

        Kind(String label) { this.label = label; }

        @Override public String toString() { return label; }
    }

    record Page(byte[] data, List<String> lines, BufferedImage logo) {}
    record Confirmation(Page page, JPanel preview) {}

    DiagnosticPrint(PrinterBackend backend) { this.backend = backend; }

    static Confirmation confirmation(PrinterSettings settings, Kind kind) throws IOException {
        return switch (kind) {
            case GRAND_TOTAL -> {
                var test = GrandTotalDiagnostic.build(settings);
                yield new Confirmation(test.page(), GrandTotalDiagnostic.preview(test, settings.printerName()));
            }
            case CALIBRATION -> {
                Page test = nativePage(settings);
                yield new Confirmation(test, preview(test, settings.printerName()));
            }
            case RECEIPT, LARGE_RECEIPT, PAYMENT_DP, WORK_ORDER, LONG_WORK_ORDER -> {
                var reference = new PrinterSettings(settings.schemaVersion(), settings.printerName(), settings.printingEngine(),
                    EscPosProfile.Font.A, settings.paperWidthMm(), settings.autoCutter(), settings.profile());
                var document = NativeDocumentRenderer.render(NativeDocumentFixtures.data(kind), reference);
                var lines = document.lines().stream().map(EscPosEncoder.PreviewLine::text).toList();
                yield new Confirmation(new Page(document.data(), lines, null),
                    NativeDocumentPreview.panel(document, settings.printerName()));
            }
        };
    }

    static Page nativePage(PrinterSettings settings) throws IOException {
        EscPosProfile profile = settings.profile();
        var selected = settings.nativeFont();
        var encoder = new EscPosEncoder(profile);
        BufferedImage logo = logo(profile);
        encoder.logo(logo);
        encoder.line(selected, BOLD, CENTER, TITLE);
        encoder.line(selected, NORMAL, CENTER, "Fixture lokal - 80 mm - " + profile.codePage());
        encoder.line(selected, NORMAL, LEFT, "Profil awal, ukur di kertas.");
        encoder.line(selected, NORMAL, LEFT, profile.printableDots() + " dot | margin "
            + profile.leftMarginDots() + "/" + profile.rightMarginDots() + " dot");

        for (EscPosProfile.Font font : EscPosProfile.Font.values()) {
            encoder.line(font, BOLD, LEFT, "FONT " + font + " - KALIBRASI");
            int columns = profile.columns(font, 1);
            encoder.line(font, NORMAL, LEFT, columns + " kolom perkiraan (normal)");
            encoder.line(font, NORMAL, LEFT, ruler(columns));
            for (EscPosEncoder.Style style : EscPosEncoder.Style.values()) {
                encoder.line(font, NORMAL, LEFT, "FONT " + font + " - " + style.name().replace('_', ' '));
                encoder.line(font, style, LEFT, PRODUCT_1);
                encoder.line(font, style, LEFT, PRODUCT_2);
                encoder.line(font, style, LEFT, LETTERS + "  " + NUMBERS);
                encoder.line(font, style, LEFT, LARGE_AMOUNT);
            }
        }

        encoder.line(selected, BOLD, LEFT, "UJI KARAKTER - FONT " + selected);
        encoder.line(selected, NORMAL, LEFT, "ABCDEFGHIJKLMNOPQRSTUVWXYZ");
        encoder.line(selected, NORMAL, LEFT, "abcdefghijklmnopqrstuvwxyz");
        encoder.line(selected, NORMAL, LEFT, NUMBERS);
        encoder.line(selected, NORMAL, LEFT, CHARACTERS);
        encoder.line(selected, NORMAL, LEFT, "Uji tinggi, jarak, dan perataan");
        encoder.line(selected, NORMAL, LEFT, "Jarak standar");
        encoder.spacing(36);
        encoder.line(selected, NORMAL, LEFT, "Jarak uji 36 dot");
        encoder.line(selected, NORMAL, LEFT, "0123456789");
        encoder.resetLineSpacing();

        encoder.line(selected, NORMAL, LEFT, ruler(profile.columns(selected, 1)));
        encoder.columns(selected, BOLD, "HARGA", "JUMLAH", "SUBTOTAL");
        encoder.line(selected, BOLD, LEFT, PRODUCT_1);
        encoder.columns(selected, NORMAL, PRICE_1, QTY_1, SUBTOTAL_1);
        encoder.line(selected, BOLD, LEFT, LONG_PRODUCT);
        encoder.columns(selected, NORMAL, PRICE_2, QTY_2, SUBTOTAL_2);
        encoder.columns(selected, DOUBLE_HEIGHT_BOLD, "Grand Total", "", TOTAL);
        encoder.line(selected, BOLD, CENTER, "Lunas");
        encoder.line(selected, NORMAL, CENTER, SLOGAN);
        encoder.line(selected, NORMAL, CENTER, settings.autoCutter() ? "Feed 6 baris + uji potong" : "Feed 6 baris");
        encoder.finish(settings.autoCutter());
        return new Page(encoder.bytes(), encoder.previewLines(), logo);
    }

    static BufferedImage logo(EscPosProfile profile) throws IOException {
        try (var in = DiagnosticPrint.class.getResourceAsStream("/manna-logo.png")) {
            if (in == null) throw new IOException("Logo Manna tidak ditemukan untuk uji cetak.");
            BufferedImage source = ImageIO.read(in);
            if (source == null) throw new IOException("Logo Manna tidak dapat dibaca.");
            return EscPosEncoder.monochrome(source, profile.contentDots() * 3 / 5);
        }
    }

    private static String ruler(int columns) {
        StringBuilder rule = new StringBuilder("|");
        for (int i = 2; i < columns; i++) rule.append(i % 10);
        return rule.append('|').toString();
    }

    static JPanel preview(Page page, String target) {
        var panel = new JPanel(new BorderLayout(0, 10));
        var heading = new JTextArea("Printer: " + target
            + "\nPastikan antrean mengarah ke printer ESC/POS 80 mm."
            + "\nPratinjau memperkirakan posisi teks. Bentuk karakter mengikuti firmware printer.");
        heading.setEditable(false);
        heading.setOpaque(false);
        heading.setLineWrap(true);
        heading.setWrapStyleWord(true);
        heading.setRows(4);
        panel.add(heading, BorderLayout.NORTH);
        var paper = new JPanel(new BorderLayout(0, 8));
        paper.setBackground(java.awt.Color.WHITE);
        paper.setBorder(BorderFactory.createEmptyBorder(10, 14, 10, 14));
        paper.add(new JLabel(new ImageIcon(page.logo())), BorderLayout.NORTH);
        var text = new JTextArea(String.join("\n", page.lines()));
        text.setFont(new Font(Font.MONOSPACED, Font.PLAIN, 13));
        text.setEditable(false);
        paper.add(text, BorderLayout.CENTER);
        var scroll = new JScrollPane(paper);
        scroll.setPreferredSize(new Dimension(615, 460));
        panel.add(scroll, BorderLayout.CENTER);
        return panel;
    }

    PrinterBackend.Submission submit(PrinterSettings settings, Page page) {
        if (!submitting.compareAndSet(false, true)) {
            return new PrinterBackend.Submission(NOT_SENT, 0, "Uji cetak sedang dikirim.");
        }
        try {
            String queue = backend.queues().find(settings.printerName());
            if (queue == null) {
                return new PrinterBackend.Submission(NOT_SENT, 0, "Printer tidak tersedia. Muat ulang daftar dan pilih kembali.");
            }
            if (settings.printingEngine() == PrinterSettings.Engine.NATIVE) {
                if (page == null) return new PrinterBackend.Submission(NOT_SENT, 0, "Pratinjau uji cetak belum dibuat.");
                return backend.submit(queue, page.data());
            }
            return jasper(queue);
        } catch (IOException error) {
            return new PrinterBackend.Submission(FAILED_BEFORE_SUBMISSION, 0, error.getMessage());
        } finally {
            submitting.set(false);
        }
    }

    private static PrinterBackend.Submission jasper(String queue) {
        JasperPrint report;
        PrinterJob job;
        try {
            report = jasperComparison();
            var service = Arrays.stream(PrinterJob.lookupPrintServices())
                .filter(printer -> queue.equalsIgnoreCase(printer.getName())).findFirst().orElse(null);
            if (service == null) {
                return new PrinterBackend.Submission(NOT_SENT, 0, "Driver Windows untuk printer tersebut tidak tersedia di JasperReports.");
            }
            job = PrinterJob.getPrinterJob();
            job.setPrintService(service);
        } catch (Exception error) {
            return new PrinterBackend.Submission(FAILED_BEFORE_SUBMISSION, 0, "Dokumen pembanding atau driver Windows tidak dapat disiapkan.");
        }
        try {
            return ThermalPrinter.print(report, job)
                ? new PrinterBackend.Submission(ACCEPTED, 0, "")
                : new PrinterBackend.Submission(NOT_SENT, 0, "Uji cetak dibatalkan di dialog Windows.");
        } catch (Exception error) {
            return new PrinterBackend.Submission(UNKNOWN, 0, "Driver Windows tidak menyelesaikan pengiriman.");
        }
    }

    static JasperPrint jasperComparison() throws Exception {
        var data = Main.JSON.createObjectNode();
        data.put("schemaVersion", 1).put("receiptLayout", 2).put("kind", "invoice");
        data.put("code", "UJI-LOKAL").put("shopName", "Manna Print").put("shopAddress", "Uji cetak lokal");
        data.put("warning", "DOKUMEN UJI").put("customerName", "Fixture lokal").put("status", "Lunas").put("slogan", SLOGAN);
        var items = data.putArray("items");
        var item = items.addObject();
        item.put("name", PRODUCT_1).put("unitPrice", PRICE_1).put("quantity", QTY_1).put("productSubtotal", SUBTOTAL_1);
        item.putArray("details").add(PRODUCT_2).add(LETTERS).add(NUMBERS).add(LARGE_AMOUNT).add(CHARACTERS);
        items.addObject().put("name", LONG_PRODUCT).put("unitPrice", PRICE_2).put("quantity", QTY_2).put("productSubtotal", SUBTOTAL_2);
        data.putArray("rows").addObject().put("label", "Grand Total").put("value", TOTAL).put("style", "grand");
        return new ReceiptRenderer().render(data);
    }
}
