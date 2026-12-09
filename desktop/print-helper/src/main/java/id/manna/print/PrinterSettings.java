package id.manna.print;

import java.util.Objects;

record PrinterSettings(int schemaVersion, String printerName, Engine printingEngine,
                       EscPosProfile.Font nativeFont, int paperWidthMm, boolean autoCutter,
                       EscPosProfile profile) {
    static final int SCHEMA_VERSION = 1;
    static final PrinterSettings DEFAULT = new PrinterSettings(
        SCHEMA_VERSION, "", Engine.JASPER, EscPosProfile.Font.A, 80, false, EscPosProfile.J82BT_TEST);

    PrinterSettings {
        Objects.requireNonNull(printerName);
        Objects.requireNonNull(printingEngine);
        Objects.requireNonNull(nativeFont);
        Objects.requireNonNull(profile);
        if (schemaVersion != SCHEMA_VERSION || paperWidthMm != 80 || printerName.length() > 512
                || printerName.chars().anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException("Pengaturan printer tidak valid.");
        }
    }

    enum Engine { NATIVE, JASPER }
}
