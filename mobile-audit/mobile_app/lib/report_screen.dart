import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:speech_to_text/speech_to_text.dart' as stt;
import 'api.dart';
import 'session.dart';
import 'login_screen.dart';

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
      final result = await Api.queryReport(token, text, desde: _iso(_desde), hasta: _iso(_hasta));
      setState(() => _report = result);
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

  Widget _buildFilas(List<dynamic> filas) {
    if (filas.isEmpty) return const SizedBox.shrink();
    final keys = (filas.first as Map<String, dynamic>).keys.where((k) => k != 'devices').toList();
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: DataTable(
        columns: keys.map((k) => DataColumn(label: Text(k))).toList(),
        rows: filas.map((fila) {
          final row = fila as Map<String, dynamic>;
          return DataRow(
            cells: keys.map((k) => DataCell(Text('${row[k] ?? ''}'))).toList(),
          );
        }).toList(),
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
                      decoration: const InputDecoration(
                        hintText: 'Ej: quiero ver mis pruebas de rendimiento de este mes',
                        border: OutlineInputBorder(),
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
                child: Text(_loading ? 'Generando reporte…' : 'Generar reporte'),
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
                            _buildFilas(_report!['filas'] as List<dynamic>),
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
