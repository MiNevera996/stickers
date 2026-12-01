package com.alfredo.stickers;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.common.moduleinstall.InstallStatusListener;
import com.google.android.gms.common.moduleinstall.ModuleInstall;
import com.google.android.gms.common.moduleinstall.ModuleInstallClient;
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest;
import com.google.android.gms.common.moduleinstall.ModuleInstallStatusUpdate;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.segmentation.subject.Subject;
import com.google.mlkit.vision.segmentation.subject.SubjectSegmentation;
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenter;
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenterOptions;

import java.io.ByteArrayOutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Recorte nativo con ML Kit Subject Segmentation (el mismo motor que usa Google para stickers). */
@CapacitorPlugin(name = "Segmenter")
public class SegmenterPlugin extends Plugin {
    private SubjectSegmenter segmenter;      // solo primer plano (rápido, para vídeo)
    private SubjectSegmenter multiSegmenter; // además, cada objeto por separado (fotos)
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private SubjectSegmenter seg() {
        if (segmenter == null) {
            segmenter = SubjectSegmentation.getClient(
                    new SubjectSegmenterOptions.Builder().enableForegroundBitmap().build());
        }
        return segmenter;
    }

    private SubjectSegmenter multi() {
        if (multiSegmenter == null) {
            multiSegmenter = SubjectSegmentation.getClient(
                    new SubjectSegmenterOptions.Builder()
                            .enableForegroundBitmap()
                            .enableMultipleSubjects(new SubjectSegmenterOptions.SubjectResultOptions.Builder()
                                    .enableSubjectBitmap().build())
                            .build());
        }
        return multiSegmenter;
    }

    /**
     * Solo la silueta: píxeles blancos con el alfa del original. Comprime muchísimo
     * mejor que la imagen a color (decenas de KB en vez de MB) → no satura el puente JS.
     */
    private static String maskPng64(Bitmap b) {
        int w = b.getWidth(), h = b.getHeight();
        int[] px = new int[w * h];
        b.getPixels(px, 0, w, 0, 0, w, h);
        for (int i = 0; i < px.length; i++) px[i] = (px[i] & 0xFF000000) | 0x00FFFFFF;
        Bitmap m = Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888);
        String out = png64(m);
        m.recycle();
        return out;
    }

    private static String png64(Bitmap b) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.PNG, 100, out);
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    /** Asegura que Play Services tiene el modelo descargado. Resuelve {ready:true} cuando está listo. */
    @PluginMethod
    public void ensureModel(PluginCall call) {
        ModuleInstallClient mic = ModuleInstall.getClient(getContext());
        mic.areModulesAvailable(seg())
                .addOnSuccessListener(r -> {
                    if (r.areModulesAvailable()) {
                        call.resolve(ready());
                    } else {
                        install(mic, call);
                    }
                })
                .addOnFailureListener(e -> call.reject("Play Services no disponible: " + e.getMessage(), "UNAVAILABLE"));
    }

    private void install(ModuleInstallClient mic, PluginCall call) {
        final InstallStatusListener[] holder = new InstallStatusListener[1];
        holder[0] = update -> {
            ModuleInstallStatusUpdate.ProgressInfo p = update.getProgressInfo();
            if (p != null && p.getTotalBytesToDownload() > 0) {
                JSObject ev = new JSObject();
                ev.put("percent", (int) (100 * p.getBytesDownloaded() / p.getTotalBytesToDownload()));
                notifyListeners("modelProgress", ev);
            }
            int st = update.getInstallState();
            if (st == ModuleInstallStatusUpdate.InstallState.STATE_COMPLETED) {
                mic.unregisterListener(holder[0]);
                call.resolve(ready());
            } else if (st == ModuleInstallStatusUpdate.InstallState.STATE_FAILED
                    || st == ModuleInstallStatusUpdate.InstallState.STATE_CANCELED) {
                mic.unregisterListener(holder[0]);
                call.reject("No se pudo descargar el modelo de Google", "UNAVAILABLE");
            }
        };
        ModuleInstallRequest req = ModuleInstallRequest.newBuilder()
                .addApi(seg())
                .setListener(holder[0])
                .build();
        mic.installModules(req)
                .addOnSuccessListener(r -> {
                    if (r.areModulesAlreadyInstalled()) {
                        mic.unregisterListener(holder[0]);
                        call.resolve(ready());
                    }
                })
                .addOnFailureListener(e -> call.reject("No se pudo descargar el modelo: " + e.getMessage(), "UNAVAILABLE"));
    }

    private JSObject ready() {
        JSObject r = new JSObject();
        r.put("ready", true);
        return r;
    }

    /**
     * Entrada: {image: base64 JPEG/PNG, subjects?: boolean, masks?: boolean}.
     * Salida: {image: PNG base64 del primer plano, subjects?: [{x,y,w,h,image}]}.
     * Con masks=true, todas las imágenes son siluetas (blanco + alfa) en vez de color.
     */
    @PluginMethod
    public void segment(PluginCall call) {
        String b64 = call.getString("image");
        boolean wantSubjects = Boolean.TRUE.equals(call.getBoolean("subjects", false));
        boolean masks = Boolean.TRUE.equals(call.getBoolean("masks", false));
        if (b64 == null) { call.reject("Falta image"); return; }
        io.execute(() -> {
            try {
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (bmp == null) { call.reject("Imagen no válida"); return; }
                (wantSubjects ? multi() : seg()).process(InputImage.fromBitmap(bmp, 0))
                        .addOnSuccessListener(io, result -> {
                            try {
                                Bitmap fg = result.getForegroundBitmap();
                                if (fg == null) { call.reject("No he encontrado ningún sujeto", "NO_SUBJECT"); return; }
                                JSObject r = new JSObject();
                                r.put("image", masks ? maskPng64(fg) : png64(fg));
                                if (wantSubjects && result.getSubjects() != null) {
                                    JSArray arr = new JSArray();
                                    for (Subject s : result.getSubjects()) {
                                        Bitmap sb = s.getBitmap();
                                        if (sb == null) continue;
                                        JSObject o = new JSObject();
                                        o.put("x", s.getStartX());
                                        o.put("y", s.getStartY());
                                        o.put("w", s.getWidth());
                                        o.put("h", s.getHeight());
                                        o.put("image", masks ? maskPng64(sb) : png64(sb));
                                        arr.put(o);
                                    }
                                    r.put("subjects", arr);
                                }
                                call.resolve(r);
                            } catch (Throwable t) {
                                call.reject("Error nativo: " + t, "NATIVE");
                            }
                        })
                        .addOnFailureListener(io, e -> call.reject("ML Kit: " + e.getMessage(), "MLKIT"));
            } catch (Throwable t) {
                call.reject("Error nativo: " + t, "NATIVE");
            }
        });
    }
}
