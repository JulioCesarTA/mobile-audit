# trace_processor_shell

Binario oficial de Perfetto para consultar trazas con SQL. No se versiona en git (pesa ~14MB y
es específico de cada sistema operativo). Bajalo así:

**Windows:**
```
curl -L -o trace_processor_shell.exe https://commondatastorage.googleapis.com/perfetto-luci-artifacts/v58.2/windows-amd64/trace_processor_shell.exe
```

**Mac/Linux (script oficial, detecta la plataforma solo):**
```
curl -LO https://get.perfetto.dev/trace_processor
chmod +x trace_processor
mv trace_processor trace_processor_shell
```

Tiene que quedar en esta misma carpeta (`backend/tools/perfetto/`) para que
`performance.service.ts` lo encuentre.
