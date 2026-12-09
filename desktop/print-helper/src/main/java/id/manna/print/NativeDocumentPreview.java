package id.manna.print;

import java.awt.BorderLayout;
import java.awt.Color;
import java.awt.Dimension;
import java.awt.Font;
import java.awt.image.BufferedImage;
import javax.swing.ImageIcon;
import javax.swing.JLabel;
import javax.swing.JPanel;
import javax.swing.JScrollPane;
import javax.swing.JTextArea;
import javax.swing.UIManager;

/** Exact bitmaps with simulated native cells for the preview. */
final class NativeDocumentPreview {
    private static final int LINE_DOTS = 30, MARGIN_DOTS = 10;

    private NativeDocumentPreview() {}

    static JPanel panel(NativeDocumentRenderer.Document document, String queue) {
        return panel(document, queue, image(document));
    }

    static JPanel panel(NativeDocumentRenderer.Document document, String queue, BufferedImage image) {
        var info = new JTextArea("Printer: " + queue
            + "\nFont " + document.font() + " · " + document.profile().printableDots() + " dot · 80 mm"
            + "\nTeks native disimulasikan. Periksa bentuk huruf, jarak bitmap, dan potongan pada cetak fisik.");
        info.setFont(UIManager.getFont("Label.font"));
        info.setEditable(false);
        info.setOpaque(false);
        info.setLineWrap(true);
        info.setWrapStyleWord(true);
        info.setRows(4);
        var panel = new JPanel(new BorderLayout(0, 8));
        panel.add(info, BorderLayout.NORTH);
        var paper = new JLabel(new ImageIcon(image));
        paper.setVerticalAlignment(JLabel.TOP);
        var scroll = new JScrollPane(paper);
        scroll.getVerticalScrollBar().setUnitIncrement(LINE_DOTS);
        scroll.setPreferredSize(new Dimension(Math.min(655, image.getWidth() + 24), Math.min(520, image.getHeight() + 4)));
        panel.add(scroll, BorderLayout.CENTER);
        return panel;
    }

    static BufferedImage image(NativeDocumentRenderer.Document document) {
        EscPosProfile profile = document.profile();
        int height = document.lines().size() * LINE_DOTS + 2 * MARGIN_DOTS;
        for (var raster : document.rasters()) height += raster.image().getHeight() + raster.feedDots();
        for (var feed : document.feeds()) height += feed.dots();
        var paper = new BufferedImage(profile.printableDots() + 2 * MARGIN_DOTS, height, BufferedImage.TYPE_BYTE_BINARY);
        var graphics = paper.createGraphics();
        try {
            graphics.setColor(Color.WHITE);
            graphics.fillRect(0, 0, paper.getWidth(), paper.getHeight());
            graphics.setColor(Color.BLACK);
            int pitch = profile.pitch(document.font());
            Font normal = new Font(Font.MONOSPACED, Font.PLAIN, 1).deriveFont(pitch * 5f / 3);
            Font bold = normal.deriveFont(Font.BOLD);
            int left = MARGIN_DOTS + profile.leftMarginDots();
            int top = MARGIN_DOTS, rasterIndex = 0, feedIndex = 0;
            for (int index = 0; index <= document.lines().size(); index++) {
                while (rasterIndex < document.rasters().size() && document.rasters().get(rasterIndex).beforeLine() == index) {
                    var raster = document.rasters().get(rasterIndex++);
                    var bitmap = raster.image();
                    int painterWidth = (bitmap.getWidth() + 7) / 8 * 8;
                    int x = raster.alignment() == EscPosEncoder.Align.CENTER ? (profile.contentDots() - painterWidth) / 2 : 0;
                    graphics.drawImage(bitmap, left + x, top, null);
                    top += bitmap.getHeight() + raster.feedDots();
                }
                while (feedIndex < document.feeds().size() && document.feeds().get(feedIndex).beforeLine() == index) {
                    top += document.feeds().get(feedIndex++).dots();
                }
                if (index == document.lines().size()) break;
                var row = document.lines().get(index);
                for (int column = 0; column < row.text().length(); column++) {
                    if (row.text().charAt(column) == ' ') continue;
                    graphics.setFont(row.boldAt(column) ? bold : normal);
                    graphics.drawString(row.text().substring(column, column + 1), left + column * pitch, top + 22);
                }
                top += LINE_DOTS;
            }
        } finally { graphics.dispose(); }
        return paper;
    }
}
