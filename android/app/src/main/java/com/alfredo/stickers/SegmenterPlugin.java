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
     * Entrada: {image: base64 JPEG/PNG, subjects?: boolean}.
     * Salida: {image: PNG base64 del primer plano, subjects?: [{x,y,w,h,image}]} (cada objeto recortado).
     */
    @PluginMethod
    public void segment(PluginCall call) {
        String b64 = call.getString("image");
        boolean wantSubjects = Boolean.TRUE.equals(call.getBoolean("subjects", false));
        if (b64 == null) { call.reject("Falta image"); return; }
        io.execute(() -> {
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (bmp == null) { call.reject("Imagen no válida"); return; }
            (wantSubjects ? multi() : seg()).process(InputImage.fromBitmap(bmp, 0))
                    .addOnSuccessListener(io, result -> {
                        Bitmap fg = result.getForegroundBitmap();
                        if (fg == null) { call.reject("No he encontrado ningún sujeto", "NO_SUBJECT"); return; }
                        JSObject r = new JSObject();
                        r.put("image", png64(fg));
                        if (wantSubjects && result.getSubjects() != null) {
                            JSArray arr = new JSArray();
                            for (Subject s : result.getSubjects()) {
                                if (s.getBitmap() == null) continue;
                                JSObject o = new JSObject();
                                o.put("x", s.getStartX());
                                o.put("y", s.getStartY());
                                o.put("w", s.getWidth());
                                o.put("h", s.getHeight());
                                o.put("image", png64(s.getBitmap()));
                                arr.put(o);
                            }
                            r.put("subjects", arr);
                        }
                        call.resolve(r);
                    })
                    .addOnFailureListener(io, e -> call.reject("ML Kit: " + e.getMessage(), "MLKIT"));
        });
    }
}
