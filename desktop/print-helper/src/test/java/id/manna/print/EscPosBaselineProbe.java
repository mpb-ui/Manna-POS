package id.manna.print;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import javax.imageio.ImageIO;

/** Run this same probe with either the published 1.0.9 or the candidate JAR on the classpath. */
public final class EscPosBaselineProbe {
    private EscPosBaselineProbe() {}

    public static void main(String[] args) throws Exception {
        if (args[0].equals("compare")) {
            compare(Path.of(args[1]), Path.of(args[2]), Path.of(args[3]));
            return;
        }
        var input = Path.of(args[1]);
        var output = Path.of(args[2]);
        Files.createDirectories(output);
        var profiles = List.of(EscPosProfile.J82BT_TEST,
            new EscPosProfile(576, 0, 0, 12, 9, EscPosProfile.CodePage.PC850),
            new EscPosProfile(448, 8, 8, 12, 9, EscPosProfile.CodePage.PC437),
            new EscPosProfile(640, 12, 12, 12, 9, EscPosProfile.CodePage.PC850));
        try (var list = Files.list(input)) {
            for (var file : list.filter(p -> p.getFileName().toString().endsWith(".json")).sorted().toList()) {
                String name = file.getFileName().toString().replaceFirst("\\.json$", "");
                var data = Main.JSON.readTree(file.toFile());
                for (int index = 0; index < profiles.size(); index++) {
                    for (var font : EscPosProfile.Font.values()) {
                        for (boolean cutter : new boolean[]{false, true}) {
                            var settings = new PrinterSettings(1, "Fixture", PrinterSettings.Engine.NATIVE,
                                font, 80, cutter, profiles.get(index));
                            var document = NativeDocumentRenderer.render(data, settings);
                            Files.write(output.resolve(name + "-p" + (index + 1) + "-" + font + "-cutter-" + cutter + ".raw"),
                                document.data());
                            if (args.length == 4 && name.equals("nota-lunas") && index == 0
                                && font == EscPosProfile.Font.A && cutter) {
                                ImageIO.write(NativeDocumentPreview.image(document), "png", Path.of(args[3]).toFile());
                            }
                        }
                    }
                }
            }
        }
    }

    private static void compare(Path baseline, Path current, Path report) throws Exception {
        List<String> names;
        try (var files = Files.list(baseline)) {
            names = files.map(Path::getFileName).map(Path::toString).sorted().toList();
        }
        try (var files = Files.list(current)) {
            if (!names.equals(files.map(Path::getFileName).map(Path::toString).sorted().toList()) || names.size() != 144) {
                throw new IllegalStateException("Expected identical lists of 144 command streams");
            }
        }
        var proof = new StringBuilder("Published 1.0.9 vs 1.0.10. 9 staged documents × 4 profiles × Font A/B × cutter off/on.\n");
        for (String name : names) {
            Path expected = baseline.resolve(name);
            long offset = Files.mismatch(expected, current.resolve(name));
            if (offset >= 0) throw new IllegalStateException(name + " differs at byte " + offset);
            proof.append(name).append("  ").append(Files.size(expected)).append(" bytes identical\n");
        }
        Files.writeString(report, proof.toString());
        System.out.println(names.size() + " ESC/POS streams match the published 1.0.9 byte-for-byte.");
    }
}
