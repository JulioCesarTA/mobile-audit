import 'dart:convert';
import 'package:http/http.dart' as http;

class ApiException implements Exception {
  final String message;
  ApiException(this.message);
  @override
  String toString() => message;
}

class Api {
  // Servidor desplegado en AWS. Para otro backend: flutter build apk --dart-define=API_BASE=http://...
  static const String baseUrl = String.fromEnvironment('API_BASE', defaultValue: 'https://18.228.79.25/api');

  static Future<Map<String, dynamic>> _handle(http.Response res) async {
    final data = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw ApiException(data['message']?.toString() ?? 'Error ${res.statusCode}');
    }
    return data;
  }

  static Future<Map<String, dynamic>> login(String email, String password) async {
    final res = await http.post(
      Uri.parse('$baseUrl/auth/login'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({'email': email, 'password': password}),
    );
    return _handle(res);
  }

  static Future<Map<String, dynamic>> register(String email, String password) async {
    final res = await http.post(
      Uri.parse('$baseUrl/auth/register'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({'email': email, 'password': password}),
    );
    return _handle(res);
  }

  static Future<Map<String, dynamic>> queryReport(
    String token,
    String text, {
    String? desde,
    String? hasta,
  }) async {
    final res = await http.post(
      Uri.parse('$baseUrl/reports/query'),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer $token',
      },
      body: jsonEncode({'text': text, 'desde': desde, 'hasta': hasta}),
    );
    return _handle(res);
  }

  static Future<Map<String, dynamic>> tableCommand(
    String token,
    String instruccion,
    List<String> columnas,
  ) async {
    final res = await http.post(
      Uri.parse('$baseUrl/reports/command'),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer $token',
      },
      body: jsonEncode({'instruccion': instruccion, 'columnas': columnas}),
    );
    return _handle(res);
  }
}
