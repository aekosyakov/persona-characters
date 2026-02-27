// Uploads local character images to Supabase Storage.
//
// Usage:
//   dart run scripts/upload_character_images.dart
//     --url SUPABASE_URL --key SERVICE_ROLE_KEY
//
// Or set env vars SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.

// ignore_for_file: avoid_print
import 'dart:io';

const characters = ['sofia', 'maya', 'lena', 'nadia', 'marcus', 'kai'];
const assetsRoot = 'assets/images/characters';

/// Files (relative to character dir) that go to the PUBLIC bucket.
const publicFiles = [
  'avatar.jpg',
  'chat_avatar.jpg',
  'profile_header.jpg',
  'level_up.jpg',
  'paywall.jpg',
];

/// Subdirectories whose contents go to the PUBLIC bucket (non-gallery).
const publicDirs = ['headers', 'avatars'];

/// Subdirectory whose contents go to the PRIVATE (gallery) bucket.
const galleryDir = 'gallery';

void main(List<String> args) async {
  final url = _arg(args, '--url') ??
      Platform.environment['SUPABASE_URL'] ??
      '';
  final key = _arg(args, '--key') ??
      Platform.environment['SUPABASE_SERVICE_ROLE_KEY'] ??
      '';

  if (url.isEmpty || key.isEmpty) {
    print('Error: Provide --url and --key arguments or set '
        'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY env vars.');
    exit(1);
  }

  final client = HttpClient();
  var uploaded = 0;
  var skipped = 0;
  var errors = 0;

  for (final charId in characters) {
    final charDir = Directory('$assetsRoot/$charId');
    if (!charDir.existsSync()) {
      print('WARN: $charDir does not exist, skipping.');
      continue;
    }

    // Upload public root files
    for (final file in publicFiles) {
      final f = File('${charDir.path}/$file');
      if (!f.existsSync()) continue;
      final remotePath = '$charId/$file';
      final result = await _upload(
        client,
        url: url,
        key: key,
        bucket: 'character-images',
        remotePath: remotePath,
        file: f,
      );
      if (result == _UploadResult.uploaded) {
        uploaded++;
      } else if (result == _UploadResult.skipped) {
        skipped++;
      } else {
        errors++;
      }
    }

    // Upload public subdirectories (headers, avatars)
    for (final subDir in publicDirs) {
      final dir = Directory('${charDir.path}/$subDir');
      if (!dir.existsSync()) continue;
      for (final entity in dir.listSync()) {
        if (entity is! File) continue;
        final fileName = entity.uri.pathSegments.last;
        final remotePath = '$charId/$subDir/$fileName';
        final result = await _upload(
          client,
          url: url,
          key: key,
          bucket: 'character-images',
          remotePath: remotePath,
          file: entity,
        );
        if (result == _UploadResult.uploaded) {
          uploaded++;
        } else if (result == _UploadResult.skipped) {
          skipped++;
        } else {
          errors++;
        }
      }
    }

    // Upload gallery images to private bucket
    final galleryDirPath = Directory('${charDir.path}/$galleryDir');
    if (galleryDirPath.existsSync()) {
      for (final entity in galleryDirPath.listSync()) {
        if (entity is! File) continue;
        final fileName = entity.uri.pathSegments.last;
        final remotePath = '$charId/$fileName';
        final result = await _upload(
          client,
          url: url,
          key: key,
          bucket: 'character-gallery',
          remotePath: remotePath,
          file: entity,
        );
        if (result == _UploadResult.uploaded) {
          uploaded++;
        } else if (result == _UploadResult.skipped) {
          skipped++;
        } else {
          errors++;
        }
      }
    }
  }

  client.close();
  print('\nDone! Uploaded: $uploaded, Skipped: $skipped, Errors: $errors');
}

enum _UploadResult { uploaded, skipped, error }

Future<_UploadResult> _upload(
  HttpClient client, {
  required String url,
  required String key,
  required String bucket,
  required String remotePath,
  required File file,
}) async {
  // Check if file already exists (HEAD request)
  final checkUri =
      Uri.parse('$url/storage/v1/object/$bucket/$remotePath');
  try {
    final headReq = await client.headUrl(checkUri);
    headReq.headers.set('Authorization', 'Bearer $key');
    headReq.headers.set('apikey', key);
    final headResp = await headReq.close();
    await headResp.drain<void>();
    if (headResp.statusCode == 200) {
      print('  SKIP $bucket/$remotePath (exists)');
      return _UploadResult.skipped;
    }
  } on Object catch (_) {
    // File doesn't exist or network error — proceed to upload
  }

  // Upload
  final uploadUri =
      Uri.parse('$url/storage/v1/object/$bucket/$remotePath');
  try {
    final bytes = await file.readAsBytes();
    final req = await client.postUrl(uploadUri);
    req.headers.set('Authorization', 'Bearer $key');
    req.headers.set('apikey', key);
    req.headers.set('Content-Type', 'image/jpeg');
    req.headers.set('x-upsert', 'true');
    req.add(bytes);
    final resp = await req.close();
    final body = await resp.transform(const SystemEncoding().decoder).join();
    if (resp.statusCode == 200) {
      print('  OK   $bucket/$remotePath');
      return _UploadResult.uploaded;
    } else {
      print('  ERR  $bucket/$remotePath (${resp.statusCode}: $body)');
      return _UploadResult.error;
    }
  } on Object catch (e) {
    print('  ERR  $bucket/$remotePath ($e)');
    return _UploadResult.error;
  }
}

String? _arg(List<String> args, String name) {
  final idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return null;
}
