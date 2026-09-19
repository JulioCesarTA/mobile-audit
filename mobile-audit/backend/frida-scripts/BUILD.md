# Cómo se generó `ssl-pinning-bypass.js`

`ssl-pinning-bypass.src.js` es el código fuente real (usa `import Java from 'frida-java-bridge'`,
sintaxis ES module). Desde Frida 16+, el puente Java ya no es un global automático: hay que
empaquetarlo con `frida-compile` para que quede embebido en un único archivo self-contained.
`ssl-pinning-bypass.js` es ese archivo ya compilado, listo para cargar con Frida — no lo edites
a mano, editá el `.src.js` y volvé a compilar.

Para volver a generarlo después de editar `ssl-pinning-bypass.src.js`:

```bash
mkdir /tmp/fridabuild && cd /tmp/fridabuild   # importante: ruta SIN espacios, frida-compile falla con espacios en el path
npm init -y
npm install --no-save frida-compile@latest frida-java-bridge@latest
cp /ruta/a/ssl-pinning-bypass.src.js .
npx frida-compile ssl-pinning-bypass.src.js -o ssl-pinning-bypass.js --no-source-maps
cp ssl-pinning-bypass.js /ruta/al/proyecto/backend/frida-scripts/
```

Usá siempre `frida-compile@latest` y `frida-java-bridge@latest`: las versiones antiguas
(`frida-compile@16.x`, `frida-java-bridge@6.x`) no se pueden empaquetar juntas porque
`frida-java-bridge@6` todavía era CommonJS. Desde `frida-java-bridge@7` es ES module puro y
compila sin problemas.
