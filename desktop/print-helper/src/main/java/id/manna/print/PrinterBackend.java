package id.manna.print;

import java.io.IOException;
import java.util.List;

interface PrinterBackend {
    record Queues(List<String> names, String windowsDefault) {
        public Queues { names = List.copyOf(names); }

        String find(String name) {
            if (name == null || name.isBlank()) return null;
            return names.stream().filter(queue -> queue.equalsIgnoreCase(name)).findFirst().orElse(null);
        }

        String initialSelection(String saved) {
            return find(saved.isBlank() ? windowsDefault : saved);
        }
    }

    enum State { NOT_SENT, FAILED_BEFORE_SUBMISSION, ACCEPTED, PARTIAL, UNKNOWN }

    record Submission(State state, int jobId, String detail) {
        String message() {
            return switch (state) {
                case NOT_SENT -> detail;
                case FAILED_BEFORE_SUBMISSION -> "Uji cetak gagal sebelum data dikirim. " + detail;
                case ACCEPTED -> "Dokumen uji diterima Windows Print Spooler"
                    + (jobId == 0 ? ". " : " (job " + Integer.toUnsignedString(jobId) + "). ")
                    + "Periksa hasil fisik pada printer.";
                case PARTIAL -> "Sebagian data uji dikirim. Periksa printer dan antrean sebelum mencetak ulang. " + detail;
                case UNKNOWN -> "Status hasil cetak tidak dapat dipastikan. Periksa printer dan antrean sebelum mencetak ulang. " + detail;
            };
        }
    }

    Queues queues() throws IOException;
    Submission submit(String printer, byte[] data);
}
