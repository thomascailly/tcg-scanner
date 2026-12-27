package fr.thomascailly.classeurtcg;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

/**
 * Reads the text of a card picture on the phone with ML Kit (no network).
 * JS: Capacitor.Plugins.TextReader.read({ image: <JPEG in base64> })
 *  -> { width, height, ms, lines: [{ text, x0, y0, x1, y1 }] } (pixels of the picture)
 * The app sorts the lines into the card's zones (code at the bottom, name at the top, HP…).
 */
@CapacitorPlugin(name = "TextReader")
public class TextReaderPlugin extends Plugin {

    private TextRecognizer recognizer;

    @Override
    public void load() {
        recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
    }

    @Override
    protected void handleOnDestroy() {
        if (recognizer != null) recognizer.close();
    }

    @PluginMethod
    public void read(PluginCall call) {
        String b64 = call.getString("image");
        if (b64 == null || b64.isEmpty()) {
            call.reject("no image");
            return;
        }
        Bitmap bmp;
        try {
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (IllegalArgumentException e) {
            call.reject("bad image");
            return;
        }
        if (bmp == null) {
            call.reject("bad image");
            return;
        }
        final Bitmap image = bmp;
        final int width = image.getWidth();
        final int height = image.getHeight();
        final long start = System.currentTimeMillis();
        recognizer
            .process(InputImage.fromBitmap(image, 0))
            .addOnSuccessListener(text -> {
                JSArray lines = new JSArray();
                for (Text.TextBlock block : text.getTextBlocks()) {
                    for (Text.Line line : block.getLines()) {
                        Rect r = line.getBoundingBox();
                        if (r == null) continue;
                        JSObject o = new JSObject();
                        o.put("text", line.getText());
                        o.put("x0", r.left);
                        o.put("y0", r.top);
                        o.put("x1", r.right);
                        o.put("y1", r.bottom);
                        lines.put(o);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("width", width);
                ret.put("height", height);
                ret.put("ms", System.currentTimeMillis() - start);
                ret.put("lines", lines);
                image.recycle();
                call.resolve(ret);
            })
            .addOnFailureListener(e -> {
                image.recycle();
                call.reject(e.getMessage() != null ? e.getMessage() : "text recognition failed");
            });
    }
}
