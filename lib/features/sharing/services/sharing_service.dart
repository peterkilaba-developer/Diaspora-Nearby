import 'dart:io';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:diaspora_nearby/features/events/models/event_data.dart';
import 'package:diaspora_nearby/features/shared/utils/whatsapp_utils.dart';

class SharingService {
  SharingService._();
  static final SharingService instance = SharingService._();

  static File? _cachedLogoFile;

  Future<File> _getLogoFile() async {
    if (_cachedLogoFile != null && _cachedLogoFile!.existsSync()) {
      return _cachedLogoFile!;
    }
    final byteData = await rootBundle.load(
      'assets/icons/logo-transparent-128.png',
    );
    final tempDir = await getTemporaryDirectory();
    final file = File('${tempDir.path}/logo.png');
    await file.writeAsBytes(
      byteData.buffer.asUint8List(
        byteData.offsetInBytes,
        byteData.lengthInBytes,
      ),
    );
    _cachedLogoFile = file;
    return file;
  }

  // Basic App Invite
  Future<void> shareApp({String? referralCode}) async {
    final appLink = referralCode != null && referralCode.isNotEmpty
        ? 'https://diasporanearby.com/invite?code=${Uri.encodeQueryComponent(referralCode)}'
        : 'https://diasporanearby.com/invite';
    final message =
        'Find people from our home country living right near us — I just joined Diaspora Nearby to see neighbors nearby and stay connected: $appLink';

    try {
      final file = await _getLogoFile();

      // Share image + text
      await SharePlus.instance.share(
        ShareParams(files: [XFile(file.path)], text: message),
      );
    } catch (e) {
      // Fallback to text only if image fails
      await SharePlus.instance.share(ShareParams(text: message));
    }
  }

  /// Builds a personalized City Roll-Call link and natural peer-to-peer message
  /// designed to be forwarded into diaspora WhatsApp & Facebook groups.
  String buildCityRollCallMessage({
    required String homeCountry,
    String? hostCity,
    String? referralCode,
  }) {
    final cleanHome = homeCountry.trim();
    final cleanCity = (hostCity ?? '').trim();
    final cleanCode = (referralCode ?? '').trim();

    final queryParams = <String, String>{};
    if (cleanCity.isNotEmpty) queryParams['city'] = cleanCity;
    if (cleanHome.isNotEmpty &&
        cleanHome.toLowerCase() != 'your home country') {
      queryParams['from'] = cleanHome;
    }
    if (cleanCode.isNotEmpty) queryParams['code'] = cleanCode;

    final inviteUri = Uri.https(
      'diasporanearby.com',
      '/invite',
      queryParams.isEmpty ? null : queryParams,
    );

    final hasHome =
        cleanHome.isNotEmpty && cleanHome.toLowerCase() != 'your home country';
    if (hasHome && cleanCity.isNotEmpty) {
      return 'Quick roll call for people from $cleanHome living in $cleanCity! '
          'I just joined Diaspora Nearby (free app) to discover and connect with people from home nearby '
          'and across the world: $inviteUri';
    }
    if (hasHome) {
      return 'I just joined Diaspora Nearby (free app) to discover and connect with people from $cleanHome '
          'nearby and across the world: $inviteUri';
    }
    return 'I just joined Diaspora Nearby (free app) to discover and connect with people from your home country '
        'nearby and across the world: $inviteUri';
  }

  Future<void> shareCityRollCallToWhatsApp({
    required String homeCountry,
    String? hostCity,
    String? referralCode,
  }) async {
    final message = buildCityRollCallMessage(
      homeCountry: homeCountry,
      hostCity: hostCity,
      referralCode: referralCode,
    );
    await shareToWhatsApp(message);
  }

  Future<void> shareCityRollCallAnywhere({
    required String homeCountry,
    String? hostCity,
    String? referralCode,
  }) async {
    final message = buildCityRollCallMessage(
      homeCountry: homeCountry,
      hostCity: hostCity,
      referralCode: referralCode,
    );
    await SharePlus.instance.share(ShareParams(text: message));
  }

  // Share Event
  Future<void> shareEvent(Event event, {String? referralCode}) async {
    final eventLink = referralCode != null && referralCode.isNotEmpty
        ? 'https://diasporanearby.com/invite?code=$referralCode'
        : 'https://diasporanearby.com/invite';

    final StringBuffer sb = StringBuffer();
    sb.writeln('Check out this event: ${event.title}');
    sb.writeln('Date: ${event.startDate}');
    sb.writeln('Location: ${event.location}');
    sb.writeln('');
    sb.writeln('Join us on Diaspora Nearby: $eventLink');

    await SharePlus.instance.share(
      ShareParams(text: sb.toString(), subject: event.title),
    );
  }

  // Share to WhatsApp directly
  Future<void> shareToWhatsApp(String message) async {
    final success = await WhatsAppUtils.shareText(message);
    if (!success) {
      // Fallback to generic share if WhatsApp not installed
      await SharePlus.instance.share(ShareParams(text: message));
    }
  }
}
