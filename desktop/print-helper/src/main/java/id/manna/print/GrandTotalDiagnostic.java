package id.manna.print;

import java.awt.BorderLayout;
import java.awt.Color;
import java.awt.Dimension;
import java.awt.Font;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import javax.swing.JPanel;
import javax.swing.JScrollPane;
import javax.swing.JTextArea;
import javax.swing.UIManager;

import static id.manna.print.EscPosEncoder.Align.*;
import static id.manna.print.EscPosEncoder.Style.*;
import static id.manna.print.EscPosProfile.Font.A;

/** The four specimens share one RAW print job and one local fixture. */
final class GrandTotalDiagnostic {
    static final long AMOUNT = 1_250_000;
    private static final String SUBTOTAL = "Subtotal", PAID = "Bayar";
    private static final String SLOGAN = "Print apa saja, di Manna aja!";
    private static final int MAX_PREVIEW_DOTS_WIDE = 590, MAX_PREVIEW_DOTS_HIGH = 440;

    private GrandTotalDiagnostic() {}

    record Sample(char letter, int offset, int beforeLine, GrandTotalRaster.Line line) {}

    record Test(DiagnosticPrint.Page page, EscPosProfile profile, List<EscPosEncoder.PreviewLine> lines,
                String fontName, double referencePoints, int referenceInkDots, List<Sample> samples) {
        String metrics() {
            var text = new StringBuilder(String.format(Locale.ROOT,
                "DPI\t%d%nFont\t%s%nReference pt\t%.3f%nNative A proxy ink dots\t%d%n",
                GrandTotalRaster.DPI, fontName, referencePoints, referenceInkDots));
            text.append("Variant\tPoints\tEm dots\tInk dots\tRaster width\tRaster height\tLayout\n");
            for (var sample : samples) {
                var line = sample.line();
                var bitmap = line.bitmap();
                text.append(String.format(Locale.ROOT, "%c\t%.3f\t%.2f\t%d\t%d\t%d\t%s%n",
                    sample.letter(), line.points(), GrandTotalRaster.pointToDots(line.points()),
                    line.glyphHeightDots(), bitmap == null ? 0 : bitmap.getWidth(),
                    bitmap == null ? 0 : bitmap.getHeight(), line.layout()));
            }
            return text.toString();
        }
    }

    static Test build(PrinterSettings settings) throws IOException {
        EscPosProfile profile = settings.profile();
        var raster = GrandTotalRaster.load();
        var encoder = new EscPosEncoder(profile);
        var logo = DiagnosticPrint.logo(profile);
        encoder.logo(logo);
        encoder.line(A, BOLD, CENTER, "GRAND TOTAL FONT TEST");
        encoder.line(A, NORMAL, CENTER, "Native Font A");

        String rule = "-".repeat(profile.columns(A, 1));
        String amount = GrandTotalRaster.rupiah(AMOUNT);
        heading(encoder, rule, "A - NATIVE FONT A BOLD", amount);
        encoder.columns(A, BOLD, GrandTotalRaster.LABEL, "", amount);
        encoder.columns(A, NORMAL, PAID, "", amount);

        var samples = new ArrayList<Sample>();
        for (int offset = 2; offset <= 4; offset++) {
            char letter = (char) ('B' + offset - 2);
            heading(encoder, rule, letter + " - BITMAP BOLD +" + offset + " PT", amount);
            var line = raster.render(profile, offset, AMOUNT);
            int beforeLine = encoder.styledPreviewLines().size();
            if (line.layout() == GrandTotalRaster.Layout.NATIVE_BOLD) {
                encoder.line(A, NORMAL, LEFT, "Fallback - Native A Bold");
                encoder.columns(A, BOLD, GrandTotalRaster.LABEL, "", amount);
            } else {
                if (line.layout() == GrandTotalRaster.Layout.TWO_LINES) {
                    encoder.line(A, NORMAL, LEFT, "Tata letak 2 baris");
                    beforeLine++;
                }
                encoder.grandTotalRaster(line.bitmap());
            }
            samples.add(new Sample(letter, offset, beforeLine, line));
            encoder.columns(A, NORMAL, PAID, "", amount);
        }
        encoder.line(A, NORMAL, LEFT, rule);
        encoder.line(A, BOLD, CENTER, SLOGAN);
        encoder.finish(settings.autoCutter());
        var page = new DiagnosticPrint.Page(encoder.bytes(), encoder.previewLines(), logo);
        int referenceInkDots = raster.render(profile, 0, AMOUNT).glyphHeightDots();
        return new Test(page, profile, encoder.styledPreviewLines(), raster.fontName(),
            raster.referencePoints(), referenceInkDots, List.copyOf(samples));
    }

    private static void heading(EscPosEncoder encoder, String rule, String title, String amount) {
        encoder.line(A, NORMAL, LEFT, rule);
        encoder.line(A, BOLD, LEFT, title);
        encoder.columns(A, NORMAL, SUBTOTAL, "", amount);
    }

    static JPanel preview(Test test, String queue) {
        var paper = new PaperPreview(test);
        var settings = test.profile();
        var sizes = new ArrayList<String>();
        for (var sample : test.samples()) {
            sizes.add(String.format(Locale.forLanguageTag("id-ID"), "%c %.2f pt (+%d)",
                sample.letter(), sample.line().points(), sample.offset()));
        }
        var details = new JTextArea(String.format(Locale.forLanguageTag("id-ID"),
            "Printer %s%nLebar %d dot · konten %d dot · profil %d dpi%n%s · acuan %.2f pt%n%s%n"
                + "A adalah simulasi Font A Bold. Nilai bentuk dan ketajaman native dari hasil cetak fisik.",
            queue, settings.printableDots(), settings.contentDots(), GrandTotalRaster.DPI,
            test.fontName(), test.referencePoints(), String.join(" · ", sizes)));
        details.setFont(UIManager.getFont("Label.font"));
        details.setEditable(false);
        details.setOpaque(false);
        details.setLineWrap(true);
        details.setWrapStyleWord(true);
        details.setColumns(54);

        var panel = new JPanel(new BorderLayout(0, 10));
        panel.add(details, BorderLayout.NORTH);
        var scroll = new JScrollPane(paper);
        scroll.setPreferredSize(new Dimension(615, paper.getPreferredSize().height + 3));
        panel.add(scroll);
        return panel;
    }

    private static final class PaperPreview extends JPanel {
        private final Test test;
        private final HashMap<Integer, BufferedImage> bitmaps = new HashMap<>();
        private final int rowHeight;
        private final double scale;
        private final Font normal, bold;

        PaperPreview(Test test) {
            this.test = test;
            int pitch = test.profile().fontADots();
            rowHeight = Math.max(25, 2 * pitch + 3);
            normal = new Font(Font.MONOSPACED, Font.PLAIN, 1).deriveFont(pitch * 5f / 3);
            bold = normal.deriveFont(Font.BOLD);
            int height = test.page().logo().getHeight() + test.lines().size() * rowHeight + 8;
            for (Sample sample : test.samples()) {
                var image = sample.line().bitmap();
                if (image == null) continue;
                bitmaps.put(sample.beforeLine(), image);
                height += image.getHeight();
            }
            int width = test.profile().printableDots();
            scale = Math.min(1, Math.min(MAX_PREVIEW_DOTS_WIDE / (double) width, MAX_PREVIEW_DOTS_HIGH / (double) height));
            setPreferredSize(new Dimension((int) Math.ceil(width * scale) + 20, (int) Math.ceil(height * scale) + 14));
            setBackground(Color.WHITE);
        }

        @Override protected void paintComponent(Graphics graphics) {
            super.paintComponent(graphics);
            var g = (Graphics2D) graphics.create();
            try {
                EscPosProfile p = test.profile();
                int left = p.leftMarginDots();
                var logo = test.page().logo();
                g.translate((getWidth() - p.printableDots() * scale) / 2, 7);
                g.scale(scale, scale);
                g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_NEAREST_NEIGHBOR);
                g.setColor(Color.BLACK);
                g.drawImage(logo, left + (p.contentDots() - logo.getWidth()) / 2, 0, null);
                int y = logo.getHeight() + 5;
                for (int index = 0; index < test.lines().size(); index++) {
                    BufferedImage image = bitmaps.get(index);
                    if (image != null) {
                        g.drawImage(image, left, y, null);
                        y += image.getHeight();
                    }
                    var line = test.lines().get(index);
                    g.setFont(line.style().bold ? bold : normal);
                    int baseline = y + Math.min(rowHeight - 2, g.getFontMetrics().getAscent() + 2);
                    for (int col = 0; col < line.text().length(); col++) {
                        if (line.text().charAt(col) == ' ') continue;
                        g.drawString(line.text().substring(col, col + 1), left + col * p.fontADots(), baseline);
                    }
                    y += rowHeight;
                }
            } finally { g.dispose(); }
        }
    }
}
