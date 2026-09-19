#!/usr/bin/env python3
"""
Corre el bypass de SSL pinning contra una app instalada en un dispositivo/emulador Android,
usando el módulo `frida` directamente (no la CLI `frida-tools`).

Por qué así y no con la CLI `frida -U -f ...`: la CLI usa prompt_toolkit para dibujar una
consola interactiva, y eso requiere un buffer de consola real de Windows. Cuando la lanza un
proceso sin terminal (como Node.js vía child_process, que es como la web dispara esto), falla
con "NoConsoleScreenBufferError" aunque todo lo demás esté bien configurado. Usando el módulo
Python directamente evitamos por completo esa dependencia: solo imprime texto plano por stdout,
que sí se puede capturar sin problema desde cualquier proceso hijo.

Uso: python ssl_bypass_runner.py <package_name> <duration_seconds> <script_path>
"""
import sys
import time
import frida


def on_message(message, data):
    # console.log/warn/error dentro del script Frida llega como type "log" (no "send").
    if message["type"] == "log":
        print(f"[script] {message['payload']}", flush=True)
    elif message["type"] == "send":
        print(f"[script] {message['payload']}", flush=True)
    elif message["type"] == "error":
        print(f"[error] {message.get('stack', message)}", flush=True)


def main():
    if len(sys.argv) < 4:
        print("Uso: ssl_bypass_runner.py <package_name> <duration_seconds> <script_path>")
        sys.exit(1)

    package_name = sys.argv[1]
    duration = int(sys.argv[2])
    script_path = sys.argv[3]

    try:
        device = frida.get_usb_device(timeout=5)
    except Exception as e:
        print(f"[error] No se encontró un dispositivo/emulador Android conectado: {e}", flush=True)
        sys.exit(1)

    print(f"[*] Dispositivo: {device.name} ({device.id})", flush=True)
    print(f"[*] Arrancando {package_name} con instrumentación...", flush=True)

    try:
        pid = device.spawn([package_name])
        session = device.attach(pid)
    except Exception as e:
        print(f"[error] No se pudo arrancar/adjuntar el proceso '{package_name}': {e}", flush=True)
        sys.exit(1)

    with open(script_path, "r", encoding="utf-8") as f:
        source = f.read()

    script = session.create_script(source)
    script.on("message", on_message)
    script.load()

    device.resume(pid)
    print(f"[*] App corriendo (PID {pid}). Bypass activo durante {duration}s. Usá la app ahora.", flush=True)

    time.sleep(duration)

    try:
        session.detach()
    except Exception:
        pass
    print("[*] Terminado.", flush=True)


if __name__ == "__main__":
    main()
