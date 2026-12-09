package id.manna.print;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.junit.jupiter.api.Assertions.*;

class PrinterSettingsTest {
    @TempDir Path folder;

    @Test void defaultIsJasperWithNoConfirmedQueueAndCutterOff() {
        var path = folder.resolve("printer-settings.json");
        var state = new LocalPrinterSettings(path).load();
        assertEquals(PrinterSettings.DEFAULT, state.settings());
        assertEquals(PrinterSettings.Engine.JASPER, state.settings().printingEngine());
        assertEquals(80, state.settings().paperWidthMm());
        assertTrue(state.settings().printerName().isEmpty());
        assertFalse(state.settings().autoCutter());
        assertFalse(Files.exists(path));
    }

    @Test void atomicallyPersistsAndReplacesOnlyLocalPrinterFields() throws Exception {
        var path = folder.resolve("printer-settings.json");
        var store = new LocalPrinterSettings(path);
        var profile = new EscPosProfile(544, 8, 8, 11, 9, EscPosProfile.CodePage.PC850);
        var nativeSettings = new PrinterSettings(1, "Thermal Café", PrinterSettings.Engine.NATIVE, EscPosProfile.Font.B, 80, true, profile);
        store.save(nativeSettings);
        assertEquals(nativeSettings, new LocalPrinterSettings(path).load().settings());
        var replacement = new PrinterSettings(1, "Printer baru", PrinterSettings.Engine.JASPER, EscPosProfile.Font.B, 80, false, profile);
        store.save(replacement);
        assertEquals(replacement, new LocalPrinterSettings(path).load().settings());
        try (var files = Files.list(folder)) { assertEquals(List.of(path), files.toList()); }
        var keys = Main.JSON.readTree(Files.readString(path)).properties().stream().map(java.util.Map.Entry::getKey).toList();
        assertEquals(List.of("schemaVersion", "printerName", "printingEngine", "nativeFont", "paperWidthMm", "autoCutter", "profile"), keys);
    }

    @Test void corruptOrUnsupportedFileRecoversSafelyAndRemainsUntilExplicitSave() throws Exception {
        var path = folder.resolve("printer-settings.json");
        var store = new LocalPrinterSettings(path);
        var settings = new PrinterSettings(1, "Test", PrinterSettings.Engine.NATIVE, EscPosProfile.Font.A, 80, false, EscPosProfile.J82BT_TEST);
        store.save(settings);
        String good = Files.readString(path);
        for (String invalid : List.of("{ invalid", "null", good + "{}", good.replace("\"schemaVersion\" : 1", "\"schemaVersion\" : 9"),
                good.replace("\"paperWidthMm\" : 80", "\"paperWidthMm\" : 58"), good.replace("\"NATIVE\"", "0"))) {
            Files.writeString(path, invalid);
            var loaded = store.load();
            assertEquals(PrinterSettings.DEFAULT, loaded.settings());
            assertFalse(loaded.warning().isEmpty());
            assertEquals(invalid, Files.readString(path));
        }
        assertThrows(IllegalArgumentException.class, () -> store.save(PrinterSettings.DEFAULT));
        store.save(settings);
        assertEquals(settings, store.load().settings());
    }

    @Test void queuesSuggestDefaultOnlyWithoutASavedSelection() {
        var queues = new PrinterBackend.Queues(List.of("Windows Default", "iware J82BT"), "windows default");
        assertEquals("Windows Default", queues.initialSelection(""));
        assertEquals("iware J82BT", queues.initialSelection("IWARE j82bt"));
        assertNull(queues.initialSelection("printer sudah dihapus"));
        assertNull(new PrinterBackend.Queues(List.of("Printer tersedia"), "").initialSelection(""));
    }
}
