package id.manna.print;

import java.awt.Color;
import java.awt.Font;
import java.awt.FontFormatException;
import java.awt.Rectangle;
import java.awt.RenderingHints;
import java.awt.font.FontRenderContext;
import java.awt.font.GlyphVector;
import java.awt.font.LineBreakMeasurer;
import java.awt.font.TextAttribute;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.text.AttributedString;
import java.text.Normalizer;
import java.text.NumberFormat;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import static id.manna.print.EscPosProfile.DPI;

/** Roboto Mono Bold composed directly in calibrated printer dots. */
final class HybridBitmapText {
    static final String LABEL = "Grand Total";
    static final int APPROVED_INCREASE_POINTS = 3;
    private static final int NATIVE_A_CELL_DOTS = 12;
    private static final int PADDING_DOTS = 1;
    private static final int SPLIT_GAP_DOTS = 3;
    private static final FontRenderContext DOTS = new FontRenderContext(null, false, true);
    private final Font bold;
    private final double referencePoints;

    private record PositionedGlyphs(GlyphVector glyphs, int left, int baseline) {}

    enum Layout { SINGLE_LINE, TWO_LINES, NATIVE_BOLD }

    record Line(double points, BufferedImage bitmap, Rectangle labelInk, Rectangle amountInk, Layout layout) {
        int glyphHeightDots() {
            return layout == Layout.SINGLE_LINE ? labelInk.union(amountInk).height
                : Math.max(labelInk.height, amountInk.height);
        }
    }

    static HybridBitmapText load() throws IOException {
        try (var in = HybridBitmapText.class.getResourceAsStream("/fonts/RobotoMono-Bold.ttf")) {
            if (in == null) throw new IOException("Font Roboto Mono Bold tidak ditemukan.");
            return new HybridBitmapText(Font.createFont(Font.TRUETYPE_FONT, in));
        } catch (FontFormatException error) {
            throw new IOException("Font Roboto Mono Bold tidak dapat dibaca.", error);
        }
    }

    private HybridBitmapText(Font bold) {
        this.bold = bold;
        // Match Roboto Mono's digit advance to the J82BT's nominal Font A pitch.
        // The resulting glyph height is a digital estimate for the firmware font.
        double advance = bold.deriveFont(1000f).createGlyphVector(DOTS, "0").getGlyphMetrics(0).getAdvanceX();
        referencePoints = NATIVE_A_CELL_DOTS * 1000 / advance * 72 / DPI;
    }

    double referencePoints() { return referencePoints; }

    String fontName() { return bold.getFontName(Locale.ROOT); }

    static double pointToDots(double points) { return points * DPI / 72; }

    static String rupiah(long amount) {
        return "Rp" + NumberFormat.getIntegerInstance(Locale.forLanguageTag("id-ID")).format(amount);
    }

    Line render(EscPosProfile profile, int extraPoints, long amount) {
        return total(profile, extraPoints, LABEL, rupiah(amount));
    }

    Line total(EscPosProfile profile, int extraPoints, String labelText, String amount) {
        return total(profile, EscPosProfile.Font.A, extraPoints, labelText, amount);
    }

    Line total(EscPosProfile profile, EscPosProfile.Font nativeFont, int extraPoints,
               String labelText, String amount) {
        double points = referencePoints + extraPoints;
        Font font = font(points);
        var label = font.createGlyphVector(DOTS, safeText(font, labelText));
        var value = font.createGlyphVector(DOTS, safeText(font, amount));
        Rectangle labelBounds = label.getPixelBounds(DOTS, 0, 0);
        Rectangle valueBounds = value.getPixelBounds(DOTS, 0, 0);

        // Raster rows are byte-aligned. Match the native columns' right edge
        // when there is space, while keeping all bytes inside the margins.
        int width = rasterWidth(profile);
        int nativeRight = profile.columns(nativeFont, 1) * profile.pitch(nativeFont);
        int right = Math.min(width, nativeRight) - PADDING_DOTS;
        int available = right - PADDING_DOTS;
        if (Math.max(labelBounds.width, valueBounds.width) > available) {
            return new Line(points, null, new Rectangle(), new Rectangle(), Layout.NATIVE_BOLD);
        }

        boolean split = labelBounds.width + profile.pitch(nativeFont) + valueBounds.width > available;
        int top = Math.min(labelBounds.y, valueBounds.y);
        int bottom = Math.max(labelBounds.y + labelBounds.height, valueBounds.y + valueBounds.height);
        int inkHeight = split ? labelBounds.height + SPLIT_GAP_DOTS + valueBounds.height : bottom - top;
        int labelBaseline = PADDING_DOTS - (split ? labelBounds.y : top);
        int valueBaseline = split ? PADDING_DOTS + labelBounds.height + SPLIT_GAP_DOTS - valueBounds.y : labelBaseline;
        int labelX = PADDING_DOTS - labelBounds.x;
        int valueX = right - valueBounds.width - valueBounds.x;
        var image = paint(width, inkHeight + 2 * PADDING_DOTS,
            List.of(new PositionedGlyphs(label, labelX, labelBaseline), new PositionedGlyphs(value, valueX, valueBaseline)));
        labelBounds.translate(labelX, labelBaseline);
        valueBounds.translate(valueX, valueBaseline);
        return new Line(points, image, ink(image, labelBounds), ink(image, valueBounds),
            split ? Layout.TWO_LINES : Layout.SINGLE_LINE);
    }

    BufferedImage leftAligned(EscPosProfile profile, String value) {
        Font font = font(referencePoints + APPROVED_INCREASE_POINTS);
        String text = safeText(font, value.isBlank() ? "—" : value);
        if (text.isEmpty()) text = "—";
        int width = rasterWidth(profile);
        int available = width - 2 * PADDING_DOTS;
        var attributed = new AttributedString(text);
        attributed.addAttribute(TextAttribute.FONT, font);
        var words = new LineBreakMeasurer(attributed.getIterator(), DOTS);
        var rows = new ArrayList<PositionedGlyphs>();
        int top = PADDING_DOTS;
        while (words.getPosition() < text.length()) {
            int start = words.getPosition();
            int end = words.nextOffset(available);
            GlyphVector glyphs;
            Rectangle bounds;
            do {
                if (end <= start) throw new IllegalArgumentException("Teks bitmap melebihi lebar cetak.");
                glyphs = font.createGlyphVector(DOTS, text.substring(start, end).strip());
                bounds = glyphs.getPixelBounds(DOTS, 0, 0);
                if (bounds.width > available) end = text.offsetByCodePoints(end, -1);
            } while (bounds.width > available);
            rows.add(new PositionedGlyphs(glyphs, PADDING_DOTS - bounds.x, top - bounds.y));
            top += bounds.height + SPLIT_GAP_DOTS;
            words.setPosition(end);
        }
        int height = top - SPLIT_GAP_DOTS + PADDING_DOTS;
        if (height > 65535) throw new IllegalArgumentException("Teks melebihi tinggi bitmap.");
        return paint(width, height, rows);
    }

    private Font font(double points) { return bold.deriveFont((float) pointToDots(points)); }

    private static int rasterWidth(EscPosProfile profile) { return profile.contentDots() / 8 * 8; }

    private static String safeText(Font font, String value) {
        String text = Normalizer.normalize(value, Normalizer.Form.NFC)
            .replaceAll("[\\p{Cc}\\p{Cf}\\p{Z}]+", " ").strip();
        if (font.canDisplayUpTo(text) != -1) {
            throw new IllegalArgumentException("Karakter bitmap tidak tersedia. Gunakan JasperReports untuk teks ini.");
        }
        return text;
    }

    private static BufferedImage paint(int width, int height, List<PositionedGlyphs> rows) {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_BYTE_BINARY);
        var graphics = image.createGraphics();
        try {
            graphics.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_OFF);
            graphics.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_ON);
            graphics.setRenderingHint(RenderingHints.KEY_DITHERING, RenderingHints.VALUE_DITHER_DISABLE);
            graphics.setColor(Color.WHITE);
            graphics.fillRect(0, 0, width, image.getHeight());
            graphics.setColor(Color.BLACK);
            for (var row : rows) graphics.drawGlyphVector(row.glyphs(), row.left(), row.baseline());
        } finally { graphics.dispose(); }
        return image;
    }

    private static Rectangle ink(BufferedImage bitmap, Rectangle area) {
        int left = area.x + area.width, top = area.y + area.height, right = -1, bottom = -1;
        for (int y = area.y; y < area.y + area.height; y++) {
            for (int x = area.x; x < area.x + area.width; x++) {
                if (bitmap.getRaster().getSample(x, y, 0) != 0) continue;
                left = Math.min(left, x);
                top = Math.min(top, y);
                right = Math.max(right, x);
                bottom = Math.max(bottom, y);
            }
        }
        return right < left ? new Rectangle() : new Rectangle(left, top, right - left + 1, bottom - top + 1);
    }
}
