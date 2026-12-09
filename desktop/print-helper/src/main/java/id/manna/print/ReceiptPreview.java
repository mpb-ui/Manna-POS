package id.manna.print;

import java.awt.BorderLayout;
import java.awt.CardLayout;
import java.awt.Color;
import java.awt.Component;
import java.awt.Dimension;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.GridBagConstraints;
import java.awt.GridBagLayout;
import java.awt.Toolkit;
import java.awt.event.InputEvent;
import java.awt.event.KeyEvent;
import javax.swing.*;

final class ReceiptPreview extends JPanel {
    private static final String DIGITAL = "Digital Preview";
    private static final String THERMAL = "Thermal Preview";
    private final CardLayout modes = new CardLayout();
    private final JPanel cards = new JPanel(modes);
    private final JPanel digital = new JPanel(new BorderLayout());
    private final JPanel thermal = new JPanel(new BorderLayout());
    private final JComboBox<String> mode = new JComboBox<>(new String[]{DIGITAL, THERMAL});
    private final JComboBox<String> zoom = new JComboBox<>(new String[]{"75%", "100%", "125%", "150%", "200%"});
    private final JLabel feedback = new JLabel(" ");
    private final JButton copy = new JButton("Salin Gambar", new CopyIcon());
    private final Timer clearFeedback = new Timer(2200, event -> feedback.setText(" "));
    private DigitalReceiptRenderer.Layout receipt;
    private SwingWorker<DigitalReceiptRenderer.Layout, Void> layoutTask;
    private SwingWorker<Void, Void> copyTask;

    ReceiptPreview(TransactionPrint transaction, JButton settings, JButton print, JButton fallback, Runnable selectThermal) {
        super(new BorderLayout());
        var toolbar = new JToolBar();
        toolbar.setFloatable(false);
        toolbar.setBorder(BorderFactory.createEmptyBorder(6, 8, 6, 8));
        toolbar.add(settings);
        toolbar.addSeparator();
        mode.setName("preview-mode");
        mode.getAccessibleContext().setAccessibleName("Mode pratinjau");
        mode.setMaximumSize(mode.getPreferredSize());
        toolbar.add(mode);
        zoom.setName("digital-zoom");
        zoom.setSelectedItem("100%");
        zoom.getAccessibleContext().setAccessibleName("Zoom Digital Preview");
        zoom.setMaximumSize(zoom.getPreferredSize());
        toolbar.add(Box.createHorizontalStrut(6));
        toolbar.add(zoom);
        toolbar.add(Box.createHorizontalGlue());
        copy.setToolTipText("Salin versi digital nota ke clipboard (Ctrl+Shift+C).");
        copy.setEnabled(false);
        copy.addActionListener(event -> copyImage());
        toolbar.add(copy);
        toolbar.add(Box.createHorizontalStrut(6));
        print.setFont(print.getFont().deriveFont(java.awt.Font.BOLD));
        toolbar.add(print);
        add(toolbar, BorderLayout.NORTH);

        digital.setName("digital-preview");
        digital.add(new JLabel("Memuat pratinjau nota…", SwingConstants.CENTER), BorderLayout.CENTER);
        thermal.setName("thermal-preview");
        setThermal(new JLabel("Memuat pratinjau cetak…", SwingConstants.CENTER));
        cards.add(digital, DIGITAL);
        cards.add(thermal, THERMAL);
        add(cards, BorderLayout.CENTER);

        clearFeedback.setRepeats(false);
        feedback.setName("clipboard-feedback");
        feedback.setBorder(BorderFactory.createEmptyBorder(3, 10, 4, 10));
        var actions = new JPanel(new BorderLayout());
        actions.add(feedback, BorderLayout.CENTER);
        actions.add(fallback, BorderLayout.EAST);
        add(actions, BorderLayout.SOUTH);
        fallback.setVisible(false);

        mode.addActionListener(event -> {
            String selected = (String) mode.getSelectedItem();
            modes.show(cards, selected);
            zoom.setEnabled(DIGITAL.equals(selected) && receipt != null);
            if (THERMAL.equals(selected)) selectThermal.run();
        });
        zoom.setEnabled(false);
        getInputMap(WHEN_IN_FOCUSED_WINDOW).put(
            KeyStroke.getKeyStroke(KeyEvent.VK_C, InputEvent.CTRL_DOWN_MASK | InputEvent.SHIFT_DOWN_MASK), "copy-receipt");
        getActionMap().put("copy-receipt", new AbstractAction() {
            @Override public void actionPerformed(java.awt.event.ActionEvent event) { copyImage(); }
        });
        layoutTask = new SwingWorker<>() {
            @Override protected DigitalReceiptRenderer.Layout doInBackground() throws Exception { return transaction.digitalReceipt(); }
            @Override protected void done() {
                if (isCancelled()) return;
                try {
                    receipt = get();
                    showDigital();
                    copy.setEnabled(true);
                    zoom.setEnabled(DIGITAL.equals(mode.getSelectedItem()));
                } catch (Exception failure) {
                    mode.setSelectedItem(THERMAL);
                    mode.setEnabled(false);
                    feedback.setText("Digital Preview tidak tersedia. Gunakan Thermal Preview untuk mencetak.");
                }
            }
        };
        layoutTask.execute();
    }

    boolean thermalSelected() { return THERMAL.equals(mode.getSelectedItem()); }

    void setThermal(JComponent view) {
        thermal.removeAll();
        thermal.add(view, BorderLayout.CENTER);
        thermal.revalidate();
        thermal.repaint();
    }

    private void showDigital() {
        var paper = new JComponent() {
            @Override protected void paintComponent(Graphics graphics) {
                var g = (Graphics2D) graphics.create();
                try {
                    double scale = (double) getWidth() / DigitalReceiptRenderer.WIDTH;
                    g.scale(scale, scale);
                    receipt.paint(g);
                } finally { g.dispose(); }
            }
        };
        paper.setName("receipt-paper");
        var page = new JPanel(new GridBagLayout());
        page.setBackground(new Color(0xE9ECEF));
        page.setBorder(BorderFactory.createEmptyBorder(12, 12, 12, 12));
        var position = new GridBagConstraints();
        position.weightx = 1;
        position.weighty = 1;
        position.anchor = GridBagConstraints.NORTH;
        page.add(paper, position);
        var scroll = new JScrollPane(page);
        scroll.setName("digital-scroll");
        scroll.getVerticalScrollBar().setUnitIncrement(24);
        scroll.setBorder(BorderFactory.createEmptyBorder());
        zoom.addActionListener(event -> sizePaper(paper));
        sizePaper(paper);
        digital.removeAll();
        digital.add(scroll, BorderLayout.CENTER);
        digital.revalidate();
        digital.repaint();
    }

    private void sizePaper(JComponent paper) {
        String selected = (String) zoom.getSelectedItem();
        int percent = Integer.parseInt(selected.substring(0, selected.length() - 1));
        paper.setPreferredSize(new Dimension(
            DigitalReceiptRenderer.WIDTH * percent / 100, (int) Math.ceil(receipt.height() * percent / 100.0)));
        paper.revalidate();
        paper.repaint();
    }

    private void copyImage() {
        if (!copy.isEnabled() || receipt == null || copyTask != null) return;
        clearFeedback.stop();
        int scale = receipt.exportScale(DigitalReceiptRenderer.clipboardByteLimit());
        if (scale == 0) {
            showFeedback("Nota terlalu panjang untuk disalin utuh pada komputer ini.");
            return;
        }
        if (scale < DigitalReceiptRenderer.EXPORT_SCALE) {
            int answer = JOptionPane.showConfirmDialog(this,
                "Nota terlalu panjang untuk resolusi 3×. Salin seluruh nota pada resolusi " + scale + "×?",
                "Salin Gambar", JOptionPane.YES_NO_OPTION, JOptionPane.QUESTION_MESSAGE);
            if (answer != JOptionPane.YES_OPTION) return;
        }
        copy.setEnabled(false);
        feedback.setText("Menyiapkan gambar nota…");
        copyTask = new SwingWorker<>() {
            @Override protected Void doInBackground() throws Exception {
                var image = receipt.image(scale, DigitalReceiptRenderer.clipboardByteLimit());
                if (!isCancelled()) ClipboardImage.copy(Toolkit.getDefaultToolkit().getSystemClipboard(), image);
                return null;
            }

            @Override protected void done() {
                copyTask = null;
                if (isCancelled()) return;
                try {
                    get();
                    showFeedback("Gambar nota berhasil disalin.");
                } catch (Exception failure) {
                    showFeedback("Gagal menyalin gambar. Silakan coba lagi.");
                } finally { copy.setEnabled(true); }
            }
        };
        copyTask.execute();
    }

    private void showFeedback(String message) {
        feedback.setText(message);
        clearFeedback.restart();
    }

    @Override public void removeNotify() {
        if (layoutTask != null) layoutTask.cancel(true);
        if (copyTask != null) copyTask.cancel(true);
        clearFeedback.stop();
        super.removeNotify();
    }

    private static final class CopyIcon implements Icon {
        @Override public int getIconWidth() { return 15; }
        @Override public int getIconHeight() { return 15; }
        @Override public void paintIcon(Component component, Graphics g, int x, int y) {
            g.setColor(component.getForeground());
            g.drawLine(x + 2, y + 1, x + 10, y + 1);
            g.drawLine(x + 2, y + 1, x + 2, y + 10);
            g.drawRect(x + 5, y + 4, 8, 10);
        }
    }
}
