# Maestro CLI

No se versiona en git (pesa ~300MB). Bajalo así:

```
curl -L -o maestro.zip https://github.com/mobile-dev-inc/Maestro/releases/latest/download/maestro.zip
unzip maestro.zip -d .
# queda: tools/maestro/maestro/bin/maestro.bat (Windows) o .../bin/maestro (Mac/Linux)
```

Mové el contenido de la carpeta `maestro/` extraída directamente acá (`backend/tools/maestro/`),
de forma que `bin/maestro.bat` (o `bin/maestro`) quede en `backend/tools/maestro/bin/`.

Necesita Java instalado (cualquier JDK 11+; en Windows podés usar el que trae Android Studio en
`C:\Program Files\Android\Android Studio\jbr`, seteando `JAVA_HOME` a esa carpeta).
