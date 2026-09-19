package com.mobileaudit.sample;

import android.app.Activity;
import android.os.Bundle;
import android.widget.TextView;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * App de ejemplo mínima para probar el pipeline de Mobile Audit (portabilidad,
 * conectividad y seguridad) sobre un APK real y compilado, sin depender de Gradle.
 *
 * Deliberadamente llama a un backend propio de pruebas que expone un endpoint
 * vulnerable a SQL injection, para validar que el módulo de seguridad lo detecta
 * a partir de la URL embebida en este código.
 */
public class MainActivity extends Activity {

    // Endpoints propios de prueba (backend local deliberadamente vulnerable,
    // ver backend/test-vulnerable-server.js). Al quedar como texto plano en el
    // bytecode, el módulo de portabilidad/conectividad/seguridad los descubre
    // sin necesidad de ejecutar la app.
    private static final String USERS_ENDPOINT = "http://localhost:4321/user?id=1";
    private static final String SEARCH_ENDPOINT = "http://localhost:4321/search?q=hola";
    private static final String ANALYTICS_ENDPOINT = "https://www.google-analytics.com/collect";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        TextView label = new TextView(this);
        label.setText("Mobile Audit Sample App");
        setContentView(label);
        fetchUserData();
    }

    private void fetchUserData() {
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    HttpURLConnection conn = (HttpURLConnection) new URL(USERS_ENDPOINT).openConnection();
                    conn.setRequestMethod("GET");
                    conn.getResponseCode();
                    conn.disconnect();
                } catch (Exception e) {
                    // app de ejemplo: sin manejo de errores real
                }
            }
        }).start();
    }
}
