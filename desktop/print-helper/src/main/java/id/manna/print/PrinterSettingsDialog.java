package id.manna.print;

import java.awt.BorderLayout;
import java.awt.Component;
import java.awt.Dialog;
import java.awt.Dimension;
import java.awt.FlowLayout;
import java.awt.GridLayout;
import java.awt.Window;
import java.awt.event.WindowAdapter;
import java.awt.event.WindowEvent;
import java.io.IOException;
import javax.swing.*;

final class PrinterSettingsDialog extends JDialog {
    private final LocalPrinterSettings store;
    private final PrinterBackend backend;
    private final DiagnosticPrint diagnostic;
    private final Runnable onSaved;
    private final PrinterSettings original;
    private EscPosProfile profile;
    private boolean busy, refreshing;
    private PrinterBackend.Queues queues = new PrinterBackend.Queues(java.util.List.of(), "");

    private final JComboBox<String> printers = new JComboBox<>();
    private final JButton refresh = new JButton("Muat Ulang Daftar");
    private final JRadioButton nativeEngine = new JRadioButton("Native ESC/POS");
    private final JRadioButton jasperEngine = new JRadioButton("JasperReports — Roboto Mono");
    private final JPanel nativeOptions = new JPanel();
    private final JRadioButton fontA = new JRadioButton("Font A — Standard");
    private final JRadioButton fontB = new JRadioButton("Font B — Compact");
    private final JCheckBox cutter = new JCheckBox("Potong kertas setelah selesai mencetak");
    private final JButton calibration = new JButton("Kalibrasi...");
    private final JComboBox<DiagnosticPrint.Kind> diagnosticKind = new JComboBox<>(DiagnosticPrint.Kind.values());
    private final JLabel grandTotalHint = new JLabel("Membandingkan ukuran Grand Total Native Bold, +2 pt, +3 pt, dan +4 pt.");
    private final JTextArea status = new JTextArea(3, 42);
    private final JButton test = new JButton("Test Print");
    private final JButton cancel = new JButton("Batal");
    private final JButton save = new JButton("Simpan Pengaturan");

    PrinterSettingsDialog(Window owner, LocalPrinterSettings store, PrinterBackend backend, Runnable onSaved) {
        super(owner, "Printer Settings", Dialog.ModalityType.APPLICATION_MODAL);
        this.store = store;
        this.backend = backend;
        this.onSaved = onSaved;
        this.diagnostic = new DiagnosticPrint(backend);
        LocalPrinterSettings.Loaded loaded = store.load();
        original = loaded.settings();
        profile = original.profile();

        var body = new JPanel();
        body.setLayout(new BoxLayout(body, BoxLayout.Y_AXIS));
        body.setBorder(BorderFactory.createEmptyBorder(16, 18, 10, 18));
        var printerRow = new JPanel(new BorderLayout(8, 0));
        printers.setPrototypeDisplayValue("Printer thermal Windows 80 mm");
        printers.setMaximumRowCount(12);
        printers.setRenderer(new DefaultListCellRenderer() {
            @Override public Component getListCellRendererComponent(JList<?> list, Object value, int index,
                                                                    boolean selected, boolean focused) {
                putClientProperty("html.disable", true);
                return super.getListCellRendererComponent(list, value, index, selected, focused);
            }
        });
        var printerLabel = heading("Printer");
        printerLabel.setLabelFor(printers);
        printerRow.add(printers, BorderLayout.CENTER);
        printerRow.add(refresh, BorderLayout.EAST);
        addRow(body, printerLabel);
        addRow(body, printerRow);
        gap(body);

        addRow(body, heading("Printing Engine"));
        group(nativeEngine, jasperEngine);
        addRow(body, nativeEngine);
        addRow(body, new JLabel("Font bawaan printer thermal untuk dokumen POS dan uji cetak."));
        addRow(body, jasperEngine);
        addRow(body, new JLabel("Font Roboto Mono melalui Windows Print Dialog."));
        nativeEngine.setSelected(original.printingEngine() == PrinterSettings.Engine.NATIVE);
        jasperEngine.setSelected(!nativeEngine.isSelected());
        gap(body);

        nativeOptions.setLayout(new BoxLayout(nativeOptions, BoxLayout.Y_AXIS));
        addRow(nativeOptions, heading("Native Font"));
        group(fontA, fontB);
        fontA.setSelected(original.nativeFont() == EscPosProfile.Font.A);
        fontB.setSelected(!fontA.isSelected());
        var fonts = new JPanel(new FlowLayout(FlowLayout.LEADING, 0, 0));
        fonts.add(fontA);
        fonts.add(Box.createHorizontalStrut(12));
        fonts.add(fontB);
        addRow(nativeOptions, fonts);
        addRow(nativeOptions, heading("Paper Width"));
        var widths = new JPanel(new FlowLayout(FlowLayout.LEADING, 0, 0));
        var narrow = new JRadioButton("58 mm");
        narrow.setEnabled(false);
        narrow.setToolTipText("Native ESC/POS mendukung kertas 80 mm.");
        var wide = new JRadioButton("80 mm", true);
        group(narrow, wide);
        widths.add(narrow);
        widths.add(Box.createHorizontalStrut(12));
        widths.add(wide);
        widths.add(Box.createHorizontalStrut(16));
        widths.add(calibration);
        addRow(nativeOptions, widths);
        cutter.setSelected(original.autoCutter());
        addRow(nativeOptions, cutter);
        gap(nativeOptions);
        var testKindLabel = heading("Jenis Uji Cetak");
        testKindLabel.setLabelFor(diagnosticKind);
        addRow(nativeOptions, testKindLabel);
        addRow(nativeOptions, diagnosticKind);
        grandTotalHint.setVisible(false);
        addRow(nativeOptions, grandTotalHint);
        gap(nativeOptions);
        addRow(body, nativeOptions);
        addRow(body, new JLabel("Pengaturan berlaku untuk akun Windows pada komputer ini."));
        gap(body);

        status.setEditable(false);
        status.setFocusable(false);
        status.setOpaque(false);
        status.setFont(UIManager.getFont("Label.font"));
        status.setLineWrap(true);
        status.setWrapStyleWord(true);
        addRow(body, status);
        var buttons = new JPanel(new FlowLayout(FlowLayout.TRAILING, 8, 10));
        buttons.add(test);
        buttons.add(cancel);
        buttons.add(save);
        add(body, BorderLayout.CENTER);
        add(buttons, BorderLayout.SOUTH);

        nativeEngine.addActionListener(event -> updateEngine());
        jasperEngine.addActionListener(event -> updateEngine());
        diagnosticKind.addActionListener(event -> {
            grandTotalHint.setVisible(diagnosticKind.getSelectedItem() == DiagnosticPrint.Kind.GRAND_TOTAL);
            pack();
        });
        printers.addActionListener(event -> updateActions());
        refresh.addActionListener(event -> reloadPrinters(selected() == null ? original.printerName() : selected(), ""));
        calibration.addActionListener(event -> calibrate());
        test.addActionListener(event -> testPrint());
        cancel.addActionListener(event -> dispose());
        save.addActionListener(event -> save());
        getRootPane().setDefaultButton(save);
        setDefaultCloseOperation(DO_NOTHING_ON_CLOSE);
        addWindowListener(new WindowAdapter() {
            @Override public void windowClosing(WindowEvent event) { if (!busy) dispose(); }
        });
        setResizable(false);
        updateEngine();
        setLocationRelativeTo(owner);
        reloadPrinters(original.printerName(), loaded.warning());
    }

    private static JLabel heading(String text) {
        var label = new JLabel(text);
        label.setFont(label.getFont().deriveFont(java.awt.Font.BOLD));
        return label;
    }

    private static void addRow(JPanel panel, JComponent component) {
        component.setAlignmentX(Component.LEFT_ALIGNMENT);
        panel.add(component);
    }

    private static void gap(JPanel panel) { panel.add(Box.createVerticalStrut(9)); }

    private static void group(AbstractButton a, AbstractButton b) {
        var buttons = new ButtonGroup();
        buttons.add(a);
        buttons.add(b);
    }

    private String selected() { return (String) printers.getSelectedItem(); }

    private void updateEngine() {
        nativeOptions.setVisible(nativeEngine.isSelected());
        pack();
    }

    private void updateActions() {
        boolean selectedQueue = queues.find(selected()) != null;
        refresh.setEnabled(!busy && !refreshing);
        printers.setEnabled(!busy && !refreshing && !queues.names().isEmpty());
        test.setEnabled(!busy && !refreshing && selectedQueue);
        save.setEnabled(test.isEnabled());
        cancel.setEnabled(!busy);
        nativeEngine.setEnabled(!busy);
        jasperEngine.setEnabled(!busy);
        fontA.setEnabled(!busy);
        fontB.setEnabled(!busy);
        cutter.setEnabled(!busy);
        calibration.setEnabled(!busy);
        diagnosticKind.setEnabled(!busy);
    }

    private void reloadPrinters(String preferred, String warning) {
        if (busy || refreshing) return;
        refreshing = true;
        status.setText("Memuat daftar printer Windows…");
        updateActions();
        new SwingWorker<PrinterBackend.Queues, Void>() {
            @Override protected PrinterBackend.Queues doInBackground() throws Exception { return backend.queues(); }
            @Override protected void done() {
                if (!isDisplayable()) return;
                String message = warning;
                try {
                    queues = get();
                    String match = queues.initialSelection(preferred);
                    printers.setModel(new DefaultComboBoxModel<>(queues.names().toArray(String[]::new)));
                    printers.setSelectedItem(match);
                    if (queues.names().isEmpty()) message += " Daftar printer Windows kosong.";
                    else if (!preferred.isBlank() && match == null) message += " Printer tersimpan tidak ditemukan. Pilih kembali.";
                    else if (preferred.isBlank() && match != null) message += " Printer default Windows disarankan. Konfirmasi pada Test Print atau Simpan.";
                    else if (match == null) message += " Pilih printer Windows.";
                } catch (Exception error) {
                    queues = new PrinterBackend.Queues(java.util.List.of(), "");
                    printers.setModel(new DefaultComboBoxModel<>());
                    Throwable cause = error.getCause();
                    message = cause instanceof IOException ? cause.getMessage() : "Daftar printer Windows tidak dapat dimuat.";
                } finally {
                    refreshing = false;
                    status.setText(message.strip());
                    updateActions();
                }
            }
        }.execute();
    }

    private PrinterSettings draft() {
        String printer = queues.find(selected());
        if (printer == null) throw new IllegalArgumentException("Pilih printer Windows terlebih dahulu.");
        return new PrinterSettings(PrinterSettings.SCHEMA_VERSION, printer,
            nativeEngine.isSelected() ? PrinterSettings.Engine.NATIVE : PrinterSettings.Engine.JASPER,
            fontA.isSelected() ? EscPosProfile.Font.A : EscPosProfile.Font.B, 80, cutter.isSelected(), profile);
    }

    private void save() {
        if (!save.isEnabled()) return;
        try {
            store.save(draft());
            onSaved.run();
            dispose();
        } catch (IOException | RuntimeException error) {
            status.setText("Pengaturan lokal tidak dapat disimpan. Periksa akses folder Manna Print Helper.");
        }
    }

    private void testPrint() {
        if (!test.isEnabled()) return;
        try {
            PrinterSettings choice = draft();
            DiagnosticPrint.Confirmation confirmation = choice.printingEngine() == PrinterSettings.Engine.NATIVE
                ? DiagnosticPrint.confirmation(choice, (DiagnosticPrint.Kind) diagnosticKind.getSelectedItem()) : null;
            DiagnosticPrint.Page page = confirmation == null ? null : confirmation.page();
            busy = true;
            updateActions();
            if (confirmation != null && !confirmNative(confirmation.preview())) {
                busy = false;
                updateActions();
                status.setText("Uji cetak dibatalkan. Belum ada data yang dikirim.");
                return;
            }
            status.setText("Menyiapkan uji cetak…");
            new SwingWorker<PrinterBackend.Submission, Void>() {
                @Override protected PrinterBackend.Submission doInBackground() { return diagnostic.submit(choice, page); }
                @Override protected void done() {
                    try { status.setText(get().message()); }
                    catch (Exception error) {
                        status.setText("Status uji cetak tidak dapat dipastikan. Periksa printer dan antrean sebelum mencetak ulang.");
                    } finally {
                        busy = false;
                        updateActions();
                    }
                }
            }.execute();
        } catch (IOException | IllegalArgumentException error) {
            busy = false;
            updateActions();
            status.setText("Uji cetak belum dikirim. " + error.getMessage());
        }
    }

    private static JOptionPane nativeConfirmation(JComponent preview) {
        Object[] options = {"Kirim Uji Cetak", "Kembali"};
        return new JOptionPane(preview, JOptionPane.PLAIN_MESSAGE,
            JOptionPane.OK_CANCEL_OPTION, null, options, options[1]);
    }

    private boolean confirmNative(JComponent preview) {
        var confirm = nativeConfirmation(preview);
        var dialog = confirm.createDialog(this, "Uji Cetak Native ESC/POS");
        try {
            dialog.setVisible(true);
            return "Kirim Uji Cetak".equals(confirm.getValue());
        } finally { dialog.dispose(); }
    }

    private void calibrate() {
        var fields = new JPanel(new GridLayout(0, 2, 8, 8));
        JSpinner area = number(fields, "Lebar cetak", profile.printableDots(), 200, 640);
        JSpinner left = number(fields, "Margin kiri", profile.leftMarginDots(), 0, 640);
        JSpinner right = number(fields, "Margin kanan", profile.rightMarginDots(), 0, 640);
        JSpinner pitchA = number(fields, "Lebar sel Font A", profile.fontADots(), 6, 16);
        JSpinner pitchB = number(fields, "Lebar sel Font B", profile.fontBDots(), 6, 16);
        var codePage = new JComboBox<>(EscPosProfile.CodePage.values());
        codePage.setSelectedItem(profile.codePage());
        fields.add(new JLabel("Code page"));
        fields.add(codePage);
        Object[] content = {"Nilai profil uji. Ukur lebar dan margin pada hasil fisik.", fields};
        while (JOptionPane.showConfirmDialog(this, content, "Kalibrasi 80 mm",
                JOptionPane.OK_CANCEL_OPTION, JOptionPane.PLAIN_MESSAGE) == JOptionPane.OK_OPTION) {
            try {
                for (var input : new JSpinner[]{area, left, right, pitchA, pitchB}) input.commitEdit();
                profile = new EscPosProfile(value(area), value(left), value(right), value(pitchA), value(pitchB),
                    (EscPosProfile.CodePage) codePage.getSelectedItem());
                status.setText("Kalibrasi uji: " + profile.printableDots() + " dot, " + profile.codePage()
                    + ". Simpan Pengaturan untuk menerapkan setelah Helper ditutup.");
                return;
            } catch (IllegalArgumentException | java.text.ParseException error) {
                JOptionPane.showMessageDialog(this, "Periksa nilai dot dan sisakan 24 kolom untuk masing-masing font.",
                    "Kalibrasi 80 mm", JOptionPane.WARNING_MESSAGE);
            }
        }
    }

    private static JSpinner number(JPanel panel, String label, int initial, int min, int max) {
        panel.add(new JLabel(label + " (dot)"));
        var input = new JSpinner(new SpinnerNumberModel(initial, min, max, 1));
        input.setPreferredSize(new Dimension(105, input.getPreferredSize().height));
        panel.add(input);
        return input;
    }

    private static int value(JSpinner input) { return ((Number) input.getValue()).intValue(); }
}
