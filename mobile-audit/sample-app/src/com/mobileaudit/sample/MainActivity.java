package com.mobileaudit.sample;

import android.app.Activity;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * App de ejemplo mínima (e-commerce chico, sin pasarela de pago real) para probar el pipeline
 * de Mobile Audit sobre un APK real y compilado, sin depender de Gradle ni de layouts XML.
 *
 * Flujos de punta a punta pensados para grabar/clasificar con Maestro + Ollama:
 * login, crear usuario, crear producto, comprar producto, cerrar sesión.
 *
 * Variante "pesada": misma UI, mismos textos, mismos flujos que la versión normal (el mismo
 * YAML de Maestro corre igual en las dos) — la única diferencia es que esta consume CPU y
 * memoria de más a propósito en segundo plano, para poder comparar el rendimiento medido de
 * una app liviana contra una pesada con el mismo flujo funcional.
 */
public class MainActivity extends Activity {

    // Endpoints propios de prueba (backend local deliberadamente vulnerable,
    // ver backend/test-vulnerable-server.js). Quedan como texto plano en el bytecode a
    // propósito, para que el módulo de portabilidad/conectividad los descubra sin ejecutar la app.
    private static final String USERS_ENDPOINT = "http://localhost:4321/user?id=1";
    private static final String SEARCH_ENDPOINT = "http://localhost:4321/search?q=hola";
    private static final String ANALYTICS_ENDPOINT = "https://www.google-analytics.com/collect";

    private static class Product {
        String name;
        String price;
        Product(String name, String price) { this.name = name; this.price = price; }
    }

    // Estado en memoria (se pierde al matar el proceso; alcanza para probar flujos).
    private final Map<String, String> users = new LinkedHashMap<>();
    private final List<Product> products = new ArrayList<>();
    private String loggedInUser = null;

    // Retenida a propósito (nunca se libera mientras el proceso viva) para inflar la memoria
    // real del proceso — es justo lo que mide `dumpsys meminfo`/Perfetto, a diferencia de
    // memoria "de paso" que el recolector de basura limpiaría enseguida.
    private static final List<byte[]> memoryHog = new ArrayList<>();
    private static volatile boolean stressRunning = true;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        users.put("admin", "1234");
        products.add(new Product("Zapatillas", "50"));
        products.add(new Product("Remera", "20"));
        showLogin();
        fetchUserData();
        startResourceStress();
    }

    /**
     * Carga de fondo deliberada, solo para comparar rendimiento contra la versión liviana:
     * - Memoria: suma ~60MB retenidos a lo largo de 30s (1MB cada 500ms).
     * - CPU: dos hilos calculando SHA-256 en loop infinito mientras la app esté viva.
     * No toca ninguna pantalla, texto ni flujo — el mismo YAML de Maestro corre idéntico.
     */
    private void startResourceStress() {
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    for (int i = 0; i < 60 && stressRunning; i++) {
                        memoryHog.add(new byte[1024 * 1024]);
                        Thread.sleep(500);
                    }
                } catch (InterruptedException ignored) {
                }
            }
        }).start();

        for (int t = 0; t < 2; t++) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        MessageDigest md = MessageDigest.getInstance("SHA-256");
                        byte[] buf = new byte[8192];
                        while (stressRunning) {
                            md.reset();
                            md.update(buf);
                            md.digest();
                        }
                    } catch (Exception ignored) {
                    }
                }
            }).start();
        }
    }

    private LinearLayout newScreen() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = 48;
        root.setPadding(pad, pad, pad, pad);
        return root;
    }

    private EditText newField(LinearLayout root, String hint, boolean password) {
        EditText field = new EditText(this);
        field.setHint(hint);
        if (password) field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        root.addView(field, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return field;
    }

    private Button newButton(LinearLayout root, String text, View.OnClickListener onClick) {
        Button b = new Button(this);
        b.setText(text);
        b.setOnClickListener(onClick);
        root.addView(b);
        return b;
    }

    // --- Pantalla: login ---
    private void showLogin() {
        LinearLayout root = newScreen();
        TextView title = new TextView(this);
        title.setText("Mobile Audit Sample App");
        root.addView(title);

        final EditText username = newField(root, "Usuario", false);
        final EditText password = newField(root, "Contraseña", true);
        final TextView status = new TextView(this);
        status.setText("");

        newButton(root, "Ingresar", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                String u = username.getText().toString();
                String p = password.getText().toString();
                if (p.equals(users.get(u))) {
                    loggedInUser = u;
                    showHome();
                } else {
                    status.setText("Usuario o contraseña incorrectos");
                }
            }
        });
        newButton(root, "Crear cuenta", new View.OnClickListener() {
            @Override
            public void onClick(View v) { showRegister(); }
        });
        root.addView(status);
        setContentView(root);
    }

    // --- Pantalla: crear usuario ---
    private void showRegister() {
        LinearLayout root = newScreen();
        TextView title = new TextView(this);
        title.setText("Crear usuario");
        root.addView(title);

        final EditText username = newField(root, "Nuevo usuario", false);
        final EditText password = newField(root, "Nueva contraseña", true);
        final TextView status = new TextView(this);
        status.setText("");

        newButton(root, "Registrarse", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                String u = username.getText().toString();
                String p = password.getText().toString();
                if (u.length() == 0 || p.length() == 0) {
                    status.setText("Completá usuario y contraseña");
                    return;
                }
                users.put(u, p);
                loggedInUser = u;
                showHome();
            }
        });
        root.addView(status);
        setContentView(root);
    }

    // --- Pantalla: home (lista de productos) ---
    private void showHome() {
        LinearLayout root = newScreen();
        TextView title = new TextView(this);
        title.setText("Bienvenido, " + loggedInUser);
        root.addView(title);

        newButton(root, "Cerrar sesión", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                loggedInUser = null;
                showLogin();
            }
        });
        newButton(root, "Crear producto", new View.OnClickListener() {
            @Override
            public void onClick(View v) { showCreateProduct(); }
        });

        TextView productsLabel = new TextView(this);
        productsLabel.setText("Productos");
        root.addView(productsLabel);

        for (final Product product : products) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            TextView label = new TextView(this);
            label.setText(product.name + " - $" + product.price);
            row.addView(label);
            newButton(row, "Comprar", new View.OnClickListener() {
                @Override
                public void onClick(View v) { showPurchaseConfirmed(product); }
            });
            root.addView(row);
        }
        setContentView(root);
    }

    // --- Pantalla: crear producto ---
    private void showCreateProduct() {
        LinearLayout root = newScreen();
        TextView title = new TextView(this);
        title.setText("Crear producto");
        root.addView(title);

        final EditText name = newField(root, "Nombre del producto", false);
        final EditText price = newField(root, "Precio", false);
        final TextView status = new TextView(this);
        status.setText("");

        newButton(root, "Guardar", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                String n = name.getText().toString();
                String pr = price.getText().toString();
                if (n.length() == 0 || pr.length() == 0) {
                    status.setText("Completá nombre y precio");
                    return;
                }
                products.add(new Product(n, pr));
                showHome();
            }
        });
        newButton(root, "Volver", new View.OnClickListener() {
            @Override
            public void onClick(View v) { showHome(); }
        });
        root.addView(status);
        setContentView(root);
    }

    // --- Pantalla: compra confirmada (sin pasarela de pago) ---
    private void showPurchaseConfirmed(Product product) {
        LinearLayout root = newScreen();
        TextView msg = new TextView(this);
        msg.setText("Compra confirmada: " + product.name + " - $" + product.price);
        root.addView(msg);
        newButton(root, "Volver", new View.OnClickListener() {
            @Override
            public void onClick(View v) { showHome(); }
        });
        setContentView(root);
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
