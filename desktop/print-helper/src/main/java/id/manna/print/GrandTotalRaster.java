package id.manna.print;

import java.awt.Color;
import java.awt.Font;
import java.awt.FontFormatException;
import java.awt.Rectangle;
import java.awt.RenderingHints;
import java.awt.font.FontRenderContext;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.text.NumberFormat;
import java.util.Locale;

/** One synthetic Grand Total line, drawn directly in printer dots. */
final class GrandTotalRaster {
    static final int DPI = 203;
    static final String LABEL = "Grand Total";
    private static final int NATIVE_A_CELL_DOTS = 12;
    private static final int PADDING_DOTS = 1;
    private static final int SPLIT_GAP_DOTS = 3;
    private static final FontRenderContext DOTS = new FontRenderContext(null, false, true);
    private final Font bold;
    private final double referencePoints;

    enum Layout { SINGLE_LINE, TWO_LINES, NATIVE_BOLD }

    record Line(double points, BufferedImage bitmap, Rectangle labelInk, Rectangle amountInk, Layout layout) {
        int glyphHeightDots() {
            return layout == Layout.SINGLE_LINE ? labelInk.union(amountInk).height
                : Math.max(labelInk.height, amountInk.height);
        }
    }

    static GrandTotalRaster load() throws IOException {
        try (var in = GrandTotalRaster.class.getResourceAsStream("/fonts/RobotoMono-Bold.ttf")) {
            if (in == null) throw new IOException("Font Roboto Mono Bold tidak ditemukan.");
            return new GrandTotalRaster(Font.createFont(Font.TRUETYPE_FONT, in));
        } catch (FontFormatException error) {
            throw new IOException("Font Roboto Mono Bold tidak dapat dibaca.", error);
        }
    }

    private GrandTotalRaster(Font bold) {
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
        double points = referencePoints + extraPoints;
        Font font = bold.deriveFont((float) pointToDots(points));
        var label = font.createGlyphVector(DOTS, LABEL);
        var value = font.createGlyphVector(DOTS, rupiah(amount));
        Rectangle labelBounds = label.getPixelBounds(DOTS, 0, 0);
        Rectangle valueBounds = value.getPixelBounds(DOTS, 0, 0);

        // Raster rows are byte-aligned. Match the native columns' right edge
        // when there is space, while keeping all bytes inside the margins.
        int width = profile.contentDots() / 8 * 8;
        int nativeRight = profile.columns(EscPosProfile.Font.A, 1) * profile.fontADots();
        int right = Math.min(width, nativeRight) - PADDING_DOTS;
        int available = right - PADDING_DOTS;
        if (Math.max(labelBounds.width, valueBounds.width) > available) {
            return new Line(points, null, new Rectangle(), new Rectangle(), Layout.NATIVE_BOLD);
        }

        boolean split = labelBounds.width + profile.fontADots() + valueBounds.width > available;
        int top = Math.min(labelBounds.y, valueBounds.y);
        int bottom = Math.max(labelBounds.y + labelBounds.height, valueBounds.y + valueBounds.height);
        int inkHeight = split ? labelBounds.height + SPLIT_GAP_DOTS + valueBounds.height : bottom - top;
        int labelBaseline = PADDING_DOTS - (split ? labelBounds.y : top);
        int valueBaseline = split ? PADDING_DOTS + labelBounds.height + SPLIT_GAP_DOTS - valueBounds.y : labelBaseline;
        int labelX = PADDING_DOTS - labelBounds.x;
        int valueX = right - valueBounds.width - valueBounds.x;
        var image = new BufferedImage(width, inkHeight + 2 * PADDING_DOTS, BufferedImage.TYPE_BYTE_BINARY);
        var graphics = image.createGraphics();
        try {
            graphics.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_OFF);
            graphics.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_ON);
            graphics.setRenderingHint(RenderingHints.KEY_DITHERING, RenderingHints.VALUE_DITHER_DISABLE);
            graphics.setColor(Color.WHITE);
            graphics.fillRect(0, 0, width, image.getHeight());
            graphics.setColor(Color.BLACK);
            graphics.drawGlyphVector(label, labelX, labelBaseline);
            graphics.drawGlyphVector(value, valueX, valueBaseline);
        } finally { graphics.dispose(); }

        labelBounds.translate(labelX, labelBaseline);
        valueBounds.translate(valueX, valueBaseline);
        return new Line(points, image, ink(image, labelBounds), ink(image, valueBounds),
            split ? Layout.TWO_LINES : Layout.SINGLE_LINE);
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
