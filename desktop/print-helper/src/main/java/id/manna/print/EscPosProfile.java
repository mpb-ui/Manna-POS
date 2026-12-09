package id.manna.print;

import java.nio.charset.Charset;
import java.util.Objects;

/** Starting measurements for an 80 mm, 203 dpi test. The roll is the calibration reference. */
record EscPosProfile(int printableDots, int leftMarginDots, int rightMarginDots,
                     int fontADots, int fontBDots, CodePage codePage) {
    static final int DPI = 203;
    static final EscPosProfile J82BT_TEST = new EscPosProfile(576, 0, 0, 12, 9, CodePage.PC437);

    EscPosProfile {
        Objects.requireNonNull(codePage);
        if (printableDots < 200 || printableDots > 640 || leftMarginDots < 0 || rightMarginDots < 0
                || leftMarginDots > printableDots || rightMarginDots > printableDots
                || fontADots < 6 || fontADots > 16 || fontBDots < 6 || fontBDots > 16
                || printableDots - leftMarginDots - rightMarginDots < 24 * Math.max(fontADots, fontBDots)) {
            throw new IllegalArgumentException("Kalibrasi harus menyisakan minimal 24 kolom untuk masing-masing font.");
        }
    }

    int contentDots() { return printableDots - leftMarginDots - rightMarginDots; }

    int dotsFromMillimeters(double millimeters) {
        return (int) Math.round(millimeters * DPI / 25.4);
    }

    int pitch(Font font) { return font == Font.A ? fontADots : fontBDots; }

    int columns(Font font, int widthMultiplier) {
        return contentDots() / (pitch(font) * widthMultiplier);
    }

    enum Font {
        A(0), B(1);
        final int command;
        Font(int command) { this.command = command; }
    }

    enum CodePage {
        PC437(0, "IBM437"), PC850(2, "IBM850");
        final int command;
        final Charset charset;

        CodePage(int command, String charset) {
            this.command = command;
            this.charset = Charset.forName(charset);
        }
    }
}
