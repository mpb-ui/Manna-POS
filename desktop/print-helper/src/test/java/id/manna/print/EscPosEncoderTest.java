package id.manna.print;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.Test;

import static id.manna.print.EscPosEncoder.Align.*;
import static id.manna.print.EscPosEncoder.Style.*;
import static id.manna.print.EscPosProfile.CodePage.*;
import static id.manna.print.EscPosProfile.Font.*;
import static org.junit.jupiter.api.Assertions.*;

class EscPosEncoderTest {
    static byte[] bytes(int... values) {
        byte[] result = new byte[values.length];
        for (int i = 0; i < values.length; i++) result[i] = (byte) values[i];
        return result;
    }

    @Test void initializesCodePageAndAppliesCalibratedMarginsAndPrintableWidth() {
        var profile = new EscPosProfile(552, 8, 8, 12, 9, PC850);
        var printer = new EscPosEncoder(profile);
        assertArrayEquals(bytes(27, '@', 27, 't', 2, 29, 'L', 8, 0, 29, 'W', 24, 2, 27, '2'), printer.bytes());
        assertEquals(44, profile.columns(A, 1));
        assertEquals(59, profile.columns(B, 1));
        assertEquals(29, profile.columns(B, 2));
        assertThrows(IllegalArgumentException.class, () -> new EscPosProfile(576, 300, 200, 12, 9, PC437));
    }

    @Test void selectsBothFirmwareFontsAndResetsEveryStyle() {
        var printer = new EscPosEncoder(EscPosProfile.J82BT_TEST);
        var styles = List.of(NORMAL, BOLD, DOUBLE_HEIGHT, DOUBLE_HEIGHT_BOLD, DOUBLE_WIDTH);
        int[][] expected = {{0,0}, {1,0}, {0,1}, {1,1}, {0,16}};
        for (var font : EscPosProfile.Font.values()) for (int i = 0; i < styles.size(); i++) {
            int offset = printer.bytes().length;
            printer.line(font, styles.get(i), CENTER, "A");
            byte[] all = printer.bytes();
            assertArrayEquals(bytes(27,'M',font == A ? 0 : 1, 27,'E',expected[i][0], 29,'!',expected[i][1],
                    27,'a',1, 'A','\n', 27,'a',0, 27,'M',0, 27,'E',0, 29,'!',0),
                Arrays.copyOfRange(all, offset, all.length));
        }
    }

    @Test void encodesKnownSymbolsAndSanitizesControlSequencesWithoutChangingSigns() {
        String characters = "Rp 1.250.000 × 3 m² −5 é °";
        byte[] compact = EscPosEncoder.encode(PC437, characters);
        assertEquals("Rp 1.250.000 x 3 m² -5 é °", new String(compact, PC437.charset));
        assertEquals("Rp 1.250.000 × 3 m² -5 é °", new String(EscPosEncoder.encode(PC850, characters), PC850.charset));
        assertEquals(" A V p @ Z", new String(EscPosEncoder.encode(PC437, "\u001bA\u001dV\u0010p\u0000@\u009bZ"), StandardCharsets.US_ASCII));
        assertArrayEquals(bytes(0x82, ' ', 0xf8), EscPosEncoder.encode(PC437, "e\u0301 °"));
        assertThrows(IllegalArgumentException.class, () -> EscPosEncoder.encode(PC850, "Label 中文"));
    }

    @Test void wrapsEncodedCellsAndAlignsPricesWithoutDroppingLongValues() {
        var profile = new EscPosProfile(336, 12, 12, 12, 9, PC437);
        var printer = new EscPosEncoder(profile);
        int width = profile.columns(A, 1);
        printer.line(A, DOUBLE_WIDTH, LEFT, "Catatan produksi " + "é".repeat(32));
        assertTrue(printer.previewLines().stream().allMatch(row -> row.getBytes(PC437.charset).length <= width / 2));
        assertEquals(32, printer.previewLines().stream().mapToInt(row -> (int) row.chars().filter(c -> c == 'é').count()).sum());
        printer.columns(A, NORMAL, "11.000", "10 lbr", "110.000");
        String table = printer.previewLines().get(printer.previewLines().size() - 1);
        assertEquals("11.000    10 lbr   110.000", table);
        assertEquals(width, table.length());
        printer.columns(A, DOUBLE_HEIGHT_BOLD, "Grand Total", "", "Rp 12.345.678.901");
        List<String> preview = printer.previewLines();
        assertEquals("Grand Total", preview.get(preview.size() - 2).strip());
        assertEquals("Rp 12.345.678.901", preview.get(preview.size() - 1).strip());
    }

    @Test void logoIsWhiteOrBlackAndPackedInRasterRowsWithPadding() {
        var source = new BufferedImage(3, 2, BufferedImage.TYPE_INT_ARGB);
        source.setRGB(0, 0, Color.BLACK.getRGB());
        source.setRGB(2, 0, Color.BLACK.getRGB());
        source.setRGB(1, 1, Color.BLACK.getRGB());
        source.setRGB(2, 1, Color.LIGHT_GRAY.getRGB());
        BufferedImage logo = EscPosEncoder.monochrome(source, 80);
        assertEquals(BufferedImage.TYPE_BYTE_BINARY, logo.getType());
        assertEquals(3, logo.getWidth());
        assertEquals(Color.WHITE.getRGB(), logo.getRGB(1, 0));
        assertEquals(Color.WHITE.getRGB(), logo.getRGB(2, 1));
        var printer = new EscPosEncoder(EscPosProfile.J82BT_TEST);
        int offset = printer.bytes().length;
        printer.logo(logo);
        byte[] all = printer.bytes();
        assertArrayEquals(bytes(27, 'a', 1, 29, 'v', '0', 0, 1, 0, 2, 0, 0xa0, 0x40, 27, 'a', 0),
            Arrays.copyOfRange(all, offset, all.length));
    }

    @Test void spacingResetsAndCuttingIsExplicitWithPaperFeedFirst() {
        for (boolean cut : List.of(false, true)) {
            var printer = new EscPosEncoder(EscPosProfile.J82BT_TEST);
            int offset = printer.bytes().length;
            printer.spacing(36);
            printer.finish(cut);
            byte[] all = printer.bytes();
            assertArrayEquals(cut ? bytes(27,'3',36,27,'2',27,'d',6,29,'V',1)
                    : bytes(27,'3',36,27,'2',27,'d',6), Arrays.copyOfRange(all, offset, all.length));
        }
    }

    @Test void diagnosticUsesActualLogoAndLabelsAllStylesForBothFonts() throws Exception {
        var profile = new EscPosProfile(552, 8, 8, 12, 9, PC850);
        var settings = new PrinterSettings(1, "Fixture", PrinterSettings.Engine.NATIVE, B, 80, false, profile);
        var page = DiagnosticPrint.nativePage(settings);
        assertEquals(BufferedImage.TYPE_BYTE_BINARY, page.logo().getType());
        assertTrue(page.logo().getWidth() <= profile.contentDots());
        assertEquals(page.logo().getWidth() * (223.0 / 1398), page.logo().getHeight(), 1.0);
        String preview = String.join("\n", page.lines());
        assertTrue(preview.contains("44 kolom") && preview.contains("59 kolom"));
        for (var font : EscPosProfile.Font.values()) for (var style : EscPosEncoder.Style.values()) {
            assertTrue(preview.contains("FONT " + font + " - " + style.name().replace('_', ' ')));
        }
        assertTrue(preview.contains("UJI KARAKTER - FONT B"));
        assertTrue(preview.contains("Rp  ×  m²  -  é  °"));
        assertTrue(preview.contains("Rp 460.000"));
        assertTrue(preview.contains("Feed 6 baris"));
        assertFalse(preview.contains("uji potong"));
        assertEquals(1, DiagnosticPrint.jasperComparison().getPages().size());
    }
}
