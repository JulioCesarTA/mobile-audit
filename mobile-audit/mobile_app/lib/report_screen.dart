import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:speech_to_text/speech_to_text.dart' as stt;
import 'api.dart';
import 'session.dart';
import 'login_screen.dart';

// Campos técnicos (ids internos, blobs de YAML, URLs de consola AWS) que no
// aportan nada a un usuario mirando la tabla en el celular — se ocultan siempre.
const _kColumnasOcultas = {
  'id',
  'userId',
  'yamlFlowId',
  'portabilityRunId',
  'screenshotUrl',
  'content',
  'awsRunArn',
  'consoleUrl',
  'devices',
};

const _kEtiquetas = <String, String>{
  'createdAt': 'Fecha',
  'passed': 'Resultado',
  'startupMs': 'Arranque (ms)',
  'cpuMs': 'CPU (ms)',
  'memoryPeakMb': 'Memoria pico (MB)',
  'memoryFinalMb': 'Memoria final (MB)',
  'batteryBefore': 'Batería antes (%)',
  'batteryAfter': 'Batería después (%)',
  'jankPercent': 'Jank (%)',
  'summary': 'Resumen',
  'appPackage': 'Paquete',
  'deviceName': 'Dispositivo',
  'tier': 'Gama',
  'osVersion': 'SO',
  'result': 'Resultado',
};

String _friendlyLabel(String key) => _kEtiquetas[key] ?? key;

class ReportScreen extends StatefulWidget {
  const ReportScreen({super.key});

  @override
  State<ReportScreen> createState() => _ReportScreenState();
}

class _ReportScreenState extends State<ReportScreen> {
  final _textController = TextEditingController();
  final stt.SpeechToText _speech = stt.SpeechToText();

  bool _speechReady = false;
  bool _listening = false;
  bool _loading = false;
  String? _error;
  String? _email;
  DateTime? _desde;
  DateTime? _hasta;

  Map<String, dynamic>? _report;
  List<dynamic> _filas = [];
  List<String> _allColumns = [];
  List<String> _visibleColumns = [];
  String? _sortColumn;
  bool _sortAsc = true;

  @override
  void initState() {
    super.initState();
    _loadEmail();
    _initSpeech();
  }

  Future<void> _loadEmail() async {
    final email = await Session.email();
    if (mounted) setState(() => _email = email);
  }

  Future<void> _initSpeech() async {
    final available = await _speech.initialize(
      onStatus: (status) {
        if (status == 'done' || status == 'notListening') {
          if (mounted) setState(() => _listening = false);
        }
      },
      onError: (_) {
        if (mounted) setState(() => _listening = false);
      },
    );
    if (mounted) setState(() => _speechReady = available);
  }

  Future<void> _toggleListening() async {
    if (_listening) {
      await _speech.stop();
      setState(() => _listening = false);
      return;
    }
    if (!_speechReady) return;
    setState(() => _listening = true);
    await _speech.listen(
      onResult: (result) {
        setState(() => _textController.text = result.recognizedWords);
      },
      listenOptions: stt.SpeechListenOptions(localeId: 'es_AR'),
    );
  }

  Future<void> _pickDate({required bool isDesde}) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: DateTime.now(),
      firstDate: DateTime(2020),
      lastDate: DateTime(2100),
    );
    if (picked == null) return;
    setState(() {
      if (isDesde) {
        _desde = picked;
      } else {
        _hasta = picked;
      }
    });
  }

  String? _iso(DateTime? d) => d == null ? null : DateFormat('yyyy-MM-dd').format(d);

  void _applySort(String columna, bool asc) {
    final sorted = List<dynamic>.from(_filas);
    sorted.sort((a, b) {
      final va = (a as Map<String, dynamic>)[columna];
      final vb = (b as Map<String, dynamic>)[columna];
      if (va == null && vb == null) return 0;
      if (va == null) return asc ? -1 : 1;
      if (vb == null) return asc ? 1 : -1;
      final na = num.tryParse('$va');
      final nb = num.tryParse('$vb');
      int cmp;
      if (na != null && nb != null) {
        cmp = na.compareTo(nb);
      } else {
        cmp = '$va'.compareTo('$vb');
      }
      return asc ? cmp : -cmp;
    });
    setState(() {
      _filas = sorted;
      _sortColumn = columna;
      _sortAsc = asc;
    });
  }

  Future<void> _runNewQuery(String text) async {
    final token = await Session.token();
    if (token == null) throw ApiException('Sesión vencida, volvé a entrar.');
    final result = await Api.queryReport(token, text, desde: _iso(_desde), hasta: _iso(_hasta));
    final filas = (result['filas'] as List<dynamic>? ?? []);
    final columns = filas.isNotEmpty
        ? (filas.first as Map<String, dynamic>).keys.where((k) => !_kColumnasOcultas.contains(k)).toList()
        : <String>[];
    setState(() {
      _report = result;
      _filas = filas;
      _allColumns = columns;
      _visibleColumns = List.from(columns);
      _sortColumn = null;
    });
  }

  Future<void> _submit() async {
    final text = _textController.text.trim();
    if (text.isEmpty) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final token = await Session.token();
      if (token == null) throw ApiException('Sesión vencida, volvé a entrar.');

      // Si ya hay una tabla en pantalla, primero le preguntamos a Ollama si esto es un
      // comando sobre ESA tabla (ordenar, ocultar/mostrar columna) antes de pedir un reporte
      // nuevo — así "ordename por fecha" no dispara una consulta nueva a la base.
      if (_report != null && _allColumns.isNotEmpty) {
        final cmd = await Api.tableCommand(token, text, _allColumns);
        final accion = cmd['accion'];
        if (accion == 'ocultar_columna' && cmd['columna'] != null) {
          setState(() => _visibleColumns.remove(cmd['columna']));
          return;
        } else if (accion == 'mostrar_columna' && cmd['columna'] != null) {
          setState(() {
            _visibleColumns = _allColumns.where((c) => _visibleColumns.contains(c) || c == cmd['columna']).toList();
          });
          return;
        } else if (accion == 'ordenar' && cmd['columna'] != null) {
          _applySort(cmd['columna'], cmd['direccion'] != 'desc');
          return;
        }
        // accion == 'nuevo_reporte': seguimos abajo con la consulta normal.
      }

      await _runNewQuery(text);
    } catch (err) {
      setState(() => _error = err.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _logout() async {
    await Session.clear();
    if (!mounted) return;
    Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const LoginScreen()));
  }

  String _formatCell(String key, dynamic value) {
    if (value == null) return '—';
    if (key == 'createdAt') {
      final d = DateTime.tryParse('$value');
      if (d != null) return DateFormat('dd/MM/yyyy').format(d);
    }
    if (value is bool) return value ? 'Sí' : 'No';
    if (key == 'passed') return value == true || value == 'true' ? 'Sí' : 'No';
    if (value is num) {
      final rounded = value is double ? double.parse(value.toStringAsFixed(1)) : value;
      return '$rounded';
    }
    return '$value';
  }

  Widget _buildTabla() {
    if (_filas.isEmpty) return const SizedBox.shrink();
    final keys = _allColumns.where((k) => _visibleColumns.contains(k)).toList();
    return Container(
      decoration: BoxDecoration(
        border: Border.all(color: Colors.black12),
        borderRadius: BorderRadius.circular(8),
      ),
      clipBehavior: Clip.antiAlias,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: DataTable(
          headingRowColor: WidgetStateProperty.all(Colors.blueGrey.shade50),
          columnSpacing: 24,
          horizontalMargin: 12,
          sortColumnIndex: _sortColumn != null ? keys.indexOf(_sortColumn!) : null,
          sortAscending: _sortAsc,
          columns: keys
              .map((k) => DataColumn(
                    label: Text(
                      _friendlyLabel(k),
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                    onSort: (i, asc) => _applySort(k, asc),
                  ))
              .toList(),
          rows: List.generate(_filas.length, (i) {
            final row = _filas[i] as Map<String, dynamic>;
            return DataRow(
              color: WidgetStateProperty.all(i.isEven ? Colors.transparent : Colors.black.withValues(alpha: 0.02)),
              cells: keys.map((k) => DataCell(Text(_formatCell(k, row[k])))).toList(),
            );
          }),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Reportes por voz'),
        actions: [
          IconButton(onPressed: _logout, icon: const Icon(Icons.logout), tooltip: 'Cerrar sesión'),
        ],
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_email != null) Text(_email!, style: const TextStyle(color: Colors.grey)),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _textController,
                      decoration: InputDecoration(
                        hintText: _report == null
                            ? 'Ej: quiero ver mis pruebas de rendimiento de este mes'
                            : 'Ej: ordename por fecha, o elimina la columna de batería',
                        border: const OutlineInputBorder(),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  IconButton.filled(
                    onPressed: _speechReady ? _toggleListening : null,
                    icon: Icon(_listening ? Icons.mic : Icons.mic_none),
                    tooltip: _speechReady ? 'Hablar' : 'Voz no disponible en este dispositivo',
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      onPressed: () => _pickDate(isDesde: true),
                      child: Text(_desde == null ? 'Desde (opcional)' : _iso(_desde)!),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: OutlinedButton(
                      onPressed: () => _pickDate(isDesde: false),
                      child: Text(_hasta == null ? 'Hasta (opcional)' : _iso(_hasta)!),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              FilledButton(
                onPressed: _loading ? null : _submit,
                child: Text(_loading ? 'Procesando…' : (_report == null ? 'Generar reporte' : 'Enviar')),
              ),
              const SizedBox(height: 16),
              if (_error != null) Text(_error!, style: const TextStyle(color: Colors.red)),
              if (_report != null)
                Expanded(
                  child: SingleChildScrollView(
                    child: Card(
                      elevation: 2,
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Tipo: ${_report!['tipo']}',
                              style: const TextStyle(fontWeight: FontWeight.bold),
                            ),
                            const SizedBox(height: 8),
                            Text(_report!['resumen'] ?? ''),
                            const SizedBox(height: 16),
                            _buildTabla(),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
