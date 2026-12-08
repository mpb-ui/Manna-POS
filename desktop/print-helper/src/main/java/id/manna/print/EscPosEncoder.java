package id.manna.print;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.CharsetEncoder;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Encodes trusted commands and single-byte text. All feed and control bytes originate here. */
final class EscPosEncoder {
    static final int ESC = 0x1b, GS = 0x1d;
    private final EscPosProfile profile;
    private final ByteArrayOutputStream output = new ByteArrayOutputStream();
    private final List<PreviewLine> preview = new ArrayList<>();

    enum Align { LEFT, CENTER, RIGHT }
    record PreviewLine(String text, Style style) {}
    enum Style {
        NORMAL(1, 1, false), BOLD(1, 1, true), DOUBLE_HEIGHT(1, 2, false),
        DOUBLE_HEIGHT_BOLD(1, 2, true), DOUBLE_WIDTH(2, 1, false);
        final int width, height;
        final boolean bold;
        Style(int width, int height, boolean bold) {
            this.width = width;
            this.height = height;
            this.bold = bold;
        }
    }

    EscPosEncoder(EscPosProfile profile) {
        this.profile = profile;
        command(ESC, '@');
        command(ESC, 't', profile.codePage().command);
        dimension('L', profile.leftMarginDots());
        dimension('W', profile.contentDots());
        resetLineSpacing();
    }

    byte[] bytes() { return output.toByteArray(); }
    List<String> previewLines() { return preview.stream().map(PreviewLine::text).toList(); }
    List<PreviewLine> styledPreviewLines() { return List.copyOf(preview); }

    private void command(int... values) {
        for (int value : values) output.write(value);
    }

    private void dimension(int command, int dots) {
        command(GS, command, dots & 0xff, dots >> 8);
    }

    private void mode(EscPosProfile.Font font, Style style) {
        command(ESC, 'M', font.command);
        command(ESC, 'E', style.bold ? 1 : 0);
        command(GS, '!', ((style.width - 1) << 4) | (style.height - 1));
    }

    private void align(Align align) { command(ESC, 'a', align.ordinal()); }

    void line(EscPosProfile.Font font, Style style, Align alignment, String text) {
        int capacity = profile.columns(font, style.width);
        mode(font, style);
        align(alignment);
        for (byte[] row : wrap(encode(profile.codePage(), text), capacity)) {
            emitLine(row, capacity, alignment, style);
        }
        align(Align.LEFT);
        mode(EscPosProfile.Font.A, Style.NORMAL);
    }

    private void emitLine(byte[] row, int capacity, Align alignment, Style style) {
        output.writeBytes(row);
        output.write('\n');
        int free = capacity - row.length;
        int offset = switch (alignment) {
            case LEFT -> 0;
            case CENTER -> free / 2;
            case RIGHT -> free;
        };
        preview.add(new PreviewLine(" ".repeat(offset) + new String(row, profile.codePage().charset), style));
    }

    void columns(EscPosProfile.Font font, Style style, String left, String center, String right) {
        byte[] a = encode(profile.codePage(), left);
        byte[] b = encode(profile.codePage(), center);
        byte[] c = encode(profile.codePage(), right);
        int width = profile.columns(font, style.width);
        int startB = (width - b.length) / 2, startC = width - c.length;
        if (startC < 0 || (b.length > 0 && (startB <= a.length || startB + b.length >= startC))
                || (b.length == 0 && a.length >= startC)) {
            line(font, style, Align.LEFT, left);
            if (!center.isEmpty()) line(font, style, Align.CENTER, center);
            line(font, style, Align.RIGHT, right);
            return;
        }
        byte[] row = new byte[width];
        Arrays.fill(row, (byte) ' ');
        System.arraycopy(a, 0, row, 0, a.length);
        System.arraycopy(b, 0, row, startB, b.length);
        System.arraycopy(c, 0, row, startC, c.length);
        mode(font, style);
        align(Align.LEFT);
        emitLine(row, width, Align.LEFT, style);
        mode(EscPosProfile.Font.A, Style.NORMAL);
    }

    void spacing(int dots) {
        if (dots < 1 || dots > 255) throw new IllegalArgumentException("Jarak baris tidak valid.");
        command(ESC, '3', dots);
    }

    void resetLineSpacing() { command(ESC, '2'); }

    void finish(boolean cutter) {
        resetLineSpacing();
        command(ESC, 'd', 6);
        if (cutter) command(GS, 'V', 1);
    }

    void logo(BufferedImage image) {
        raster(image, Align.CENTER);
        align(Align.LEFT);
    }

    void grandTotalRaster(BufferedImage image) {
        mode(EscPosProfile.Font.A, Style.NORMAL);
        raster(image, Align.LEFT);
        mode(EscPosProfile.Font.A, Style.NORMAL);
    }

    private void raster(BufferedImage image, Align alignment) {
        int width = image.getWidth(), height = image.getHeight(), stride = (width + 7) / 8;
        if (stride * 8 > profile.contentDots() || height > 65535) {
            throw new IllegalArgumentException("Bitmap melebihi area cetak.");
        }
        align(alignment);
        command(GS, 'v', '0', 0, stride & 0xff, stride >> 8, height & 0xff, height >> 8);
        for (int y = 0; y < height; y++) {
            for (int group = 0; group < stride; group++) {
                int bits = 0;
                for (int bit = 0; bit < 8; bit++) {
                    int x = group * 8 + bit;
                    if (x < width && (image.getRGB(x, y) & 0xffffff) == 0) bits |= 1 << (7 - bit);
                }
                output.write(bits);
            }
        }
    }

    static BufferedImage monochrome(BufferedImage logo, int maxWidth) {
        int width = Math.min(maxWidth, logo.getWidth());
        int height = Math.max(1, (int) Math.round(width * (double) logo.getHeight() / logo.getWidth()));
        BufferedImage scaled = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = scaled.createGraphics();
        try {
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, width, height);
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.drawImage(logo, 0, 0, width, height, null);
        } finally { g.dispose(); }
        BufferedImage bitmap = new BufferedImage(width, height, BufferedImage.TYPE_BYTE_BINARY);
        for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) {
            int pixel = scaled.getRGB(x, y);
            int luminance = 299 * ((pixel >> 16) & 255) + 587 * ((pixel >> 8) & 255) + 114 * (pixel & 255);
            bitmap.setRGB(x, y, luminance < 150_000 ? Color.BLACK.getRGB() : Color.WHITE.getRGB());
        }
        return bitmap;
    }

    static byte[] encode(EscPosProfile.CodePage page, String text) {
        CharsetEncoder encoder = page.charset.newEncoder();
        StringBuilder safe = new StringBuilder();
        Normalizer.normalize(text, Normalizer.Form.NFC).codePoints().forEach(cp -> {
            if (Character.isISOControl(cp) || Character.getType(cp) == Character.FORMAT
                    || Character.isWhitespace(cp) || Character.isSpaceChar(cp)) {
                safe.append(' ');
                return;
            }
            String character = switch (cp) {
                case '−', '–', '—', '·' -> "-";
                default -> new String(Character.toChars(cp));
            };
            if (!encoder.canEncode(character)) {
                character = switch (cp) {
                    case '×' -> "x";
                    case '²' -> "2";
                    default -> throw new IllegalArgumentException(
                        "Karakter tidak tersedia pada " + page.name() + ". Gunakan JasperReports untuk teks ini.");
                };
            }
            safe.append(character);
        });
        byte[] bytes = safe.toString().getBytes(page.charset);
        for (byte value : bytes) {
            int unsigned = value & 255;
            if (unsigned < 32 || unsigned == 127) {
                throw new IllegalArgumentException("Karakter kontrol pada teks tidak dapat dicetak.");
            }
        }
        return bytes;
    }

    private static List<byte[]> wrap(byte[] text, int capacity) {
        List<byte[]> lines = new ArrayList<>();
        int start = 0;
        while (text.length - start > capacity) {
            int end = start + capacity;
            int space = end;
            while (space > start && text[space] != ' ') space--;
            if (space > start) end = space;
            lines.add(Arrays.copyOfRange(text, start, end));
            start = end;
            while (start < text.length && text[start] == ' ') start++;
        }
        if (start < text.length || lines.isEmpty()) lines.add(Arrays.copyOfRange(text, start, text.length));
        return lines;
    }
}
