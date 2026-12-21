import java.awt.*;
import java.awt.geom.*;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.file.*;
import javax.imageio.*;
import javax.imageio.stream.ImageOutputStream;

public class OptimizeAssets {
    public static void main(String[] args) throws Exception {
        Path webArt = Path.of("frontend/web/public/art");
        Path mpAssets = Path.of("frontend/miniprogram/src/assets");
        Path tabDir = mpAssets.resolve("tab");
        Files.createDirectories(tabDir);

        // Resize and optimize web art assets so total assets stay well under 300 KiB
        compress(webArt.resolve("relief.jpg"), mpAssets.resolve("relief.jpg"), 960, 0.72f);
        compress(webArt.resolve("lake.jpg"), mpAssets.resolve("lake.jpg"), 720, 0.74f);
        compress(webArt.resolve("covers1.jpg"), mpAssets.resolve("covers1.jpg"), 720, 0.76f);
        compress(webArt.resolve("portraits.jpg"), mpAssets.resolve("portraits.jpg"), 512, 0.76f);

        // Generate crisp 72x72 line-art PNG icons for native wx tabBar
        Color muted = new Color(0x68, 0x76, 0x6F);
        Color pine = new Color(0x10, 0x64, 0x51);
        Color soft = new Color(0xD3, 0xE9, 0xDF);

        drawTab(tabDir.resolve("home.png"), "home", muted, null);
        drawTab(tabDir.resolve("home-active.png"), "home", pine, soft);
        drawTab(tabDir.resolve("library.png"), "library", muted, null);
        drawTab(tabDir.resolve("library-active.png"), "library", pine, soft);
        drawTab(tabDir.resolve("shelf.png"), "shelf", muted, null);
        drawTab(tabDir.resolve("shelf-active.png"), "shelf", pine, soft);
        drawTab(tabDir.resolve("me.png"), "me", muted, null);
        drawTab(tabDir.resolve("me-active.png"), "me", pine, soft);
    }

    static void compress(Path src, Path dst, int maxDim, float quality) throws Exception {
        BufferedImage img = ImageIO.read(src.toFile());
        double scale = Math.min(1.0, (double) maxDim / Math.max(img.getWidth(), img.getHeight()));
        int w = Math.max(1, (int) Math.round(img.getWidth() * scale));
        int h = Math.max(1, (int) Math.round(img.getHeight() * scale));
        BufferedImage out = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = out.createGraphics();
        g.setColor(Color.WHITE);
        g.fillRect(0, 0, w, h);
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
        g.drawImage(img, 0, 0, w, h, null);
        g.dispose();

        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpg").next();
        ImageWriteParam param = writer.getDefaultWriteParam();
        param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
        param.setCompressionQuality(quality);
        try (ImageOutputStream ios = ImageIO.createImageOutputStream(dst.toFile())) {
            writer.setOutput(ios);
            writer.write(null, new IIOImage(out, null, null), param);
        } finally {
            writer.dispose();
        }
        System.out.printf("Optimized %s -> %dx%d (%d bytes)%n", dst.getFileName(), w, h, Files.size(dst));
    }

    static void drawTab(Path dst, String kind, Color stroke, Color fill) throws Exception {
        int s = 72;
        BufferedImage img = new BufferedImage(s, s, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        g.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);
        g.setStroke(new BasicStroke(fill != null ? 4.6f : 4.0f, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));

        if ("home".equals(kind)) {
            Ellipse2D circle = new Ellipse2D.Double(10, 10, 52, 52);
            if (fill != null) { g.setColor(stroke); g.fill(circle); }
            else { g.setColor(stroke); g.draw(circle); }
            Path2D needle = new Path2D.Double();
            needle.moveTo(46, 26); needle.lineTo(39, 39); needle.lineTo(26, 46); needle.lineTo(33, 33); needle.closePath();
            if (fill != null) { g.setColor(Color.WHITE); g.fill(needle); }
            else { g.setColor(stroke); g.draw(needle); }
        } else if ("library".equals(kind)) {
            Path2D left = new Path2D.Double();
            left.moveTo(36, 20); left.curveTo(28, 16, 18, 16, 12, 20); left.lineTo(12, 54);
            left.curveTo(18, 50, 28, 50, 36, 54); left.closePath();
            Path2D right = new Path2D.Double();
            right.moveTo(36, 20); right.curveTo(44, 16, 54, 16, 60, 20); right.lineTo(60, 54);
            right.curveTo(54, 50, 44, 50, 36, 54); right.closePath();
            if (fill != null) { g.setColor(fill); g.fill(left); g.fill(right); }
            g.setColor(stroke); g.draw(left); g.draw(right);
        } else if ("shelf".equals(kind)) {
            if (fill != null) {
                g.setColor(fill);
                g.fillRoundRect(12, 16, 12, 38, 4, 4);
                g.fillRoundRect(27, 12, 12, 42, 4, 4);
            }
            g.setColor(stroke);
            g.drawLine(8, 58, 64, 58);
            g.drawLine(15, 50, 15, 18);
            g.drawLine(28, 50, 28, 12);
            g.drawLine(41, 50, 41, 20);
            g.drawLine(58, 50, 49, 16);
        } else {
            Ellipse2D head = new Ellipse2D.Double(23, 12, 26, 26);
            Path2D body = new Path2D.Double();
            body.moveTo(13, 60); body.curveTo(13, 45, 24, 40, 36, 40); body.curveTo(48, 40, 59, 45, 59, 60);
            if (fill != null) {
                g.setColor(fill);
                g.fill(head);
                Path2D closed = (Path2D) body.clone(); closed.closePath();
                g.fill(closed);
            }
            g.setColor(stroke);
            g.draw(head);
            g.draw(body);
        }
        g.dispose();
        ImageIO.write(img, "png", dst.toFile());
    }
}
