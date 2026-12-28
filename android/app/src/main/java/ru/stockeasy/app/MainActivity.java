package ru.stockeasy.app;

import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Locale;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (this.bridge != null) {
            WebView webView = this.bridge.getWebView();
            if (webView != null) {
                webView.addJavascriptInterface(new NativeFileBridge(this), "StockeasyNativeFiles");
            }
        }
    }

    private static final class NativeFileBridge {
        private final BridgeActivity activity;

        NativeFileBridge(BridgeActivity activity) {
            this.activity = activity;
        }

        private static String jsonEscape(String s) {
            if (s == null) return "";
            return s.replace("\\", "\\\\")
                    .replace("\"", "\\\"")
                    .replace("\n", "\\n")
                    .replace("\r", "\\r");
        }

        private static String sanitizeFilename(String raw) {
            String name = raw == null ? "" : raw.trim();
            name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_");
            while (name.contains("..")) {
                name = name.replace("..", "_");
            }
            name = name.replaceAll("^\\.+", "");
            if (name.isEmpty()) {
                name = "document.bin";
            }
            return name;
        }

        private static String resolveMime(String rawMime, String filename) {
            String lower = filename.toLowerCase(Locale.ROOT);
            if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            if (lower.endsWith(".xls")) return "application/vnd.ms-excel";
            if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            if (lower.endsWith(".doc")) return "application/msword";
            if (lower.endsWith(".pdf")) return "application/pdf";
            if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
            if (lower.endsWith(".png")) return "image/png";
            if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
            if (rawMime != null && !rawMime.trim().isEmpty() && !rawMime.equals("application/octet-stream")) {
                return rawMime.trim();
            }
            return "*/*";
        }

        @JavascriptInterface
        public String saveAndOpenBase64(String base64Data, String filename, String mimeType) {
            try {
                if (base64Data == null || base64Data.isEmpty()) {
                    return "{\"ok\":false,\"error\":\"Empty file payload\"}";
                }
                String payload = base64Data;
                int commaIdx = payload.indexOf(',');
                if (payload.startsWith("data:") && commaIdx != -1) {
                    payload = payload.substring(commaIdx + 1);
                }
                byte[] bytes = Base64.decode(payload, Base64.DEFAULT);
                String safeName = sanitizeFilename(filename);
                String resolvedMime = resolveMime(mimeType, safeName);

                File downloadsDir = new File(activity.getCacheDir(), "downloads");
                if (!downloadsDir.exists() && !downloadsDir.mkdirs()) {
                    return "{\"ok\":false,\"error\":\"Failed to create cache downloads dir\"}";
                }
                File outFile = new File(downloadsDir, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                    fos.flush();
                }

                // Best-effort copy into public Downloads on Android 10+
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    try {
                        ContentResolver resolver = activity.getContentResolver();
                        ContentValues values = new ContentValues();
                        values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                        values.put(MediaStore.Downloads.MIME_TYPE, resolvedMime);
                        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Stockeasy");
                        Uri dlUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                        if (dlUri != null) {
                            try (OutputStream os = resolver.openOutputStream(dlUri)) {
                                if (os != null) {
                                    os.write(bytes);
                                    os.flush();
                                }
                            }
                        }
                    } catch (Throwable ignored) {
                        // Cache FileProvider copy still opens reliably
                    }
                }

                final Uri contentUri = FileProvider.getUriForFile(
                    activity,
                    activity.getPackageName() + ".fileprovider",
                    outFile
                );

                activity.runOnUiThread(() -> {
                    Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                    viewIntent.setDataAndType(contentUri, resolvedMime);
                    viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    try {
                        activity.startActivity(Intent.createChooser(viewIntent, safeName));
                    } catch (ActivityNotFoundException e) {
                        Intent sendIntent = new Intent(Intent.ACTION_SEND);
                        sendIntent.setType(resolvedMime);
                        sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                        sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                        try {
                            activity.startActivity(Intent.createChooser(sendIntent, safeName));
                        } catch (Throwable ignored) {}
                    }
                });

                return "{\"ok\":true}";
            } catch (Throwable e) {
                return "{\"ok\":false,\"error\":\"" + jsonEscape(e.getMessage()) + "\"}";
            }
        }
    }
}
