package id.manna.print;

import com.fasterxml.jackson.databind.DeserializationFeature;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.util.Objects;
import static java.nio.file.StandardCopyOption.ATOMIC_MOVE;
import static java.nio.file.StandardCopyOption.REPLACE_EXISTING;
import static java.nio.file.StandardOpenOption.WRITE;

final class LocalPrinterSettings {
    private static final int MAX_BYTES = 8192;
    private final Path path;

    record Loaded(PrinterSettings settings, String warning) {}

    LocalPrinterSettings(Path path) { this.path = path.toAbsolutePath(); }

    static Path helperDirectory() {
        String local = System.getenv("LOCALAPPDATA");
        return Path.of(local == null || local.isBlank() ? System.getProperty("user.home") : local, "MannaPrintHelper");
    }

    static LocalPrinterSettings forCurrentUser() {
        return new LocalPrinterSettings(helperDirectory().resolve("printer-settings.json"));
    }

    Loaded load() {
        try (var in = Files.newInputStream(path)) {
            byte[] bytes = in.readNBytes(MAX_BYTES + 1);
            if (bytes.length > MAX_BYTES) throw new IOException("Configuration size");
            PrinterSettings settings = Main.JSON.readerFor(PrinterSettings.class)
                .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .with(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
                .with(DeserializationFeature.FAIL_ON_MISSING_CREATOR_PROPERTIES)
                .with(DeserializationFeature.FAIL_ON_NUMBERS_FOR_ENUMS)
                .readValue(bytes);
            if (settings.printerName().isBlank()) throw new IOException("No confirmed printer");
            return new Loaded(settings, "");
        } catch (NoSuchFileException absent) {
            return new Loaded(PrinterSettings.DEFAULT, "");
        } catch (IOException | RuntimeException invalid) {
            return new Loaded(PrinterSettings.DEFAULT, "Pengaturan lokal tidak terbaca. Pilih printer dan simpan kembali.");
        }
    }

    void save(PrinterSettings settings) throws IOException {
        Objects.requireNonNull(settings);
        if (settings.printerName().isBlank()) throw new IllegalArgumentException("Pilih printer terlebih dahulu.");
        Files.createDirectories(path.getParent());
        Path tmp = Files.createTempFile(path.getParent(), "printer-settings-", ".tmp");
        try {
            Files.write(tmp, Main.JSON.writerWithDefaultPrettyPrinter().writeValueAsBytes(settings));
            try (FileChannel file = FileChannel.open(tmp, WRITE)) { file.force(true); }
            Files.move(tmp, path, ATOMIC_MOVE, REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(tmp);
        }
    }
}
