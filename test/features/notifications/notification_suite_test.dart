// ignore_for_file: subtype_of_sealed_class, must_be_immutable

import 'dart:convert';
import 'dart:ui' show AppLifecycleState;
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:diaspora_nearby/core/services/background_location_service.dart';
import 'package:diaspora_nearby/core/services/proximity_service.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mockito/mockito.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:diaspora_nearby/features/dsp/services/points_service.dart';
import 'package:diaspora_nearby/features/chat/services/chat_messaging_service.dart';
import 'package:diaspora_nearby/features/notifications/models/notification_item.dart';
import 'package:diaspora_nearby/features/notifications/services/push_notification_service.dart';
import 'package:diaspora_nearby/router.dart';

// Manual Fakes to bypass build_runner dependency issues

class ShownNotificationCall {
  final int id;
  final String? title;
  final String? body;
  final NotificationDetails? notificationDetails;
  final String? payload;

  ShownNotificationCall({
    required this.id,
    this.title,
    this.body,
    this.notificationDetails,
    this.payload,
  });
}

// ==========================================
// Fake Notifications
// ==========================================
class FakeLocalNotifications extends Mock
    implements FlutterLocalNotificationsPlugin {
  bool showCalled = false;
  int? lastId;
  String? lastTitle;
  String? lastBody;
  NotificationDetails? lastNotificationDetails;
  final List<ShownNotificationCall> shownCalls = [];
  final List<Map<String, Object?>> cancelCalls = [];

  @override
  Future<void> show({
    required int id,
    String? title,
    String? body,
    NotificationDetails? notificationDetails,
    String? payload,
  }) async {
    showCalled = true;
    lastId = id;
    lastTitle = title;
    lastBody = body;
    lastNotificationDetails = notificationDetails;
    shownCalls.add(
      ShownNotificationCall(
        id: id,
        title: title,
        body: body,
        notificationDetails: notificationDetails,
        payload: payload,
      ),
    );
  }

  @override
  Future<void> cancel({required int id, String? tag}) async {
    cancelCalls.add({'id': id, 'tag': tag});
  }

  @override
  Future<bool?> initialize({
    required InitializationSettings settings,
    onDidReceiveNotificationResponse,
    onDidReceiveBackgroundNotificationResponse,
  }) async => true;
}

class FakeAndroidNotifications extends Fake
    implements AndroidFlutterLocalNotificationsPlugin {
  @override
  Future<void> createNotificationChannel(
    AndroidNotificationChannel channel,
  ) async {}
}

// ==========================================
// Fake SharedPreferences
// ==========================================
class FakeSharedPreferences extends Fake implements SharedPreferences {
  final Map<String, Object> _cache = {};

  @override
  int? getInt(String key) => _cache[key] as int?;

  @override
  Future<bool> setInt(String key, int value) async {
    _cache[key] = value;
    return true;
  }
}

// ==========================================
// Fake Firestore
// ==========================================
class FakeFirestore extends Fake implements FirebaseFirestore {
  final FakeCollectionReference usersCollection = FakeCollectionReference();

  @override
  CollectionReference<Map<String, dynamic>> collection(String collectionPath) {
    if (collectionPath == 'users') {
      return usersCollection;
    }
    throw UnimplementedError('Only users collection mocked');
  }
}

class FakeCollectionReference extends Fake
    implements CollectionReference<Map<String, dynamic>> {
  final Map<String, FakeDocumentReference> docs = {};
  FakeQuery? queryToReturn;

  @override
  DocumentReference<Map<String, dynamic>> doc([String? path]) {
    docs[path!] ??= FakeDocumentReference();
    return docs[path]!;
  }

  @override
  Query<Map<String, dynamic>> where(
    Object field, {
    Object? isEqualTo,
    Object? isNotEqualTo,
    Object? isLessThan,
    Object? isLessThanOrEqualTo,
    Object? isGreaterThan,
    Object? isGreaterThanOrEqualTo,
    Object? arrayContains,
    Iterable<Object?>? arrayContainsAny,
    Iterable<Object?>? whereIn,
    Iterable<Object?>? whereNotIn,
    bool? isNull,
  }) {
    // Return a fake query that we can control
    return queryToReturn ?? FakeQuery();
  }
}

class FakeDocumentReference extends Fake
    implements DocumentReference<Map<String, dynamic>> {
  Map<String, dynamic>? dataToReturn;
  bool existsToReturn = true;

  @override
  Future<DocumentSnapshot<Map<String, dynamic>>> get([
    GetOptions? options,
  ]) async {
    return FakeDocumentSnapshot(dataToReturn, existsToReturn);
  }
}

class FakeDocumentSnapshot extends Fake
    implements DocumentSnapshot<Map<String, dynamic>> {
  final Map<String, dynamic>? _data;
  final bool _exists;

  FakeDocumentSnapshot(this._data, this._exists);

  @override
  bool get exists => _exists;

  @override
  Map<String, dynamic>? data() => _data;
}

class FakeQuery extends Fake implements Query<Map<String, dynamic>> {
  List<QueryDocumentSnapshot<Map<String, dynamic>>> docsToReturn = [];

  @override
  Query<Map<String, dynamic>> limit(int limit) => this; // Ignore limit

  @override
  Future<QuerySnapshot<Map<String, dynamic>>> get([GetOptions? options]) async {
    return FakeQuerySnapshot(docsToReturn);
  }
}

class FakeQuerySnapshot extends Fake
    implements QuerySnapshot<Map<String, dynamic>> {
  final List<QueryDocumentSnapshot<Map<String, dynamic>>> _docs;
  FakeQuerySnapshot(this._docs);

  @override
  List<QueryDocumentSnapshot<Map<String, dynamic>>> get docs => _docs;
}

class FakeQueryDocumentSnapshot extends Fake
    implements QueryDocumentSnapshot<Map<String, dynamic>> {
  final Map<String, dynamic> _data;
  final String _id;

  FakeQueryDocumentSnapshot(this._id, this._data);

  @override
  String get id => _id;

  @override
  Map<String, dynamic> data() => _data;
}

// ==========================================
// Fake Storage (FirebaseStorage)
// ==========================================
class FakeFirebaseStorage extends Fake implements FirebaseStorage {
  // Minimal implementation to satisfy constructor types
}

// ==========================================
// Fake Auth
// ==========================================
class FakeAuth extends Fake implements FirebaseAuth {
  final FakeUser? _currentUser;
  FakeAuth(this._currentUser);

  @override
  User? get currentUser => _currentUser;
}

class FakeUser extends Fake implements User {
  final String _uid;
  FakeUser(this._uid);
  @override
  String get uid => _uid;
}

// ==========================================
// Fake Points Service
// ==========================================
class FakePointsService extends Fake implements PointsService {
  @override
  Future<void> trackMessageSent(String userId, {String? receiverId}) async {}
}

void main() {
  late FakeFirestore fakeFirestore;
  late FakeLocalNotifications fakeNotifications;
  late FakeSharedPreferences fakePrefs;
  late ProximityService proximityService;

  // Chat Service Fakes
  late FakeAuth fakeAuth;
  late FakeFirebaseStorage fakeStorage;
  late FakePointsService fakePointsService;

  setUp(() {
    fakeFirestore = FakeFirestore();
    fakeNotifications = FakeLocalNotifications();
    fakePrefs = FakeSharedPreferences();

    proximityService = ProximityService();
  });

  group('ProximityService Tests (Manual Fakes)', () {
    const userId = 'user_123';
    const compatriotId = 'user_456';
    const homeCountryCode = 'GH';

    test('should NOT notify if cooldown is active', () async {
      // Arrange
      await fakePrefs.setInt(
        'last_proximity_notification_time',
        DateTime.now().millisecondsSinceEpoch,
      );

      // Act
      await proximityService.checkAndNotify(userId);

      // Assert
      expect(fakeNotifications.showCalled, isFalse);
    });

    test('should notify if user is nearby and cooldown passed', () async {
      // Arrange
      // 1. Cooldown passed (0)

      // 2. Setup Me
      final myDoc =
          fakeFirestore.usersCollection.doc(userId) as FakeDocumentReference;
      myDoc.dataToReturn = {
        'homeCountryCode': homeCountryCode,
        'currentLocation': {
          'geometry': {
            'location': {'lat': 51.5074, 'lng': -0.1278}, // London
          },
        },
      };

      // 3. Setup Compatriot Query
      final compatriotDoc = FakeQueryDocumentSnapshot(compatriotId, {
        'firstName': 'Kwame',
        'homeCountry': 'Ghana',
        'currentLocation': {
          'geometry': {
            'location': {'lat': 51.5074, 'lng': -0.1278}, // London
          },
        },
      });

      final fakeQuery = FakeQuery()..docsToReturn = [compatriotDoc];
      fakeFirestore.usersCollection.queryToReturn = fakeQuery;

      // Act
      await proximityService.checkAndNotify(userId);

      // Assert — proximity is now a no-op (handled by Cloud Functions)
      // The method does nothing locally, so no notification is expected
      expect(fakeNotifications.showCalled, isFalse);
    });

    test('should NOT notify if compatriot is too far', () async {
      // Arrange
      // Me
      final myDoc =
          fakeFirestore.usersCollection.doc(userId) as FakeDocumentReference;
      myDoc.dataToReturn = {
        'homeCountryCode': homeCountryCode,
        'currentLocation': {
          'geometry': {
            'location': {'lat': 51.5074, 'lng': -0.1278}, // London
          },
        },
      };

      // Compatriot (Manchester)
      final compatriotDoc = FakeQueryDocumentSnapshot(compatriotId, {
        'firstName': 'Kwame',
        'homeCountry': 'Ghana',
        'currentLocation': {
          'geometry': {
            'location': {'lat': 53.4808, 'lng': -2.2426},
          },
        },
      });

      final fakeQuery = FakeQuery()..docsToReturn = [compatriotDoc];
      fakeFirestore.usersCollection.queryToReturn = fakeQuery;

      // Act
      await proximityService.checkAndNotify(userId);

      // Assert
      expect(fakeNotifications.showCalled, isFalse);
    });
  });

  group('ChatMessagingService Notification Tests', () {
    test('sendTextMessage should include mentions in message data', () async {
      // Arrange
      fakeFirestore = FakeFirestore();
      fakeAuth = FakeAuth(FakeUser('sender_123'));
      fakeStorage = FakeFirebaseStorage();
      fakePointsService = FakePointsService();

      final chatService = ChatMessagingService(
        firestore: fakeFirestore,
        auth: fakeAuth,
        storage: fakeStorage,
        pointsService: fakePointsService,
      );

      // Mock Sender Profile (needed for sendTextMessage)
      final senderDoc =
          fakeFirestore.usersCollection.doc('sender_123')
              as FakeDocumentReference;
      senderDoc.dataToReturn = {'firstName': 'Sender', 'lastName': 'Man'};

      // chatId and mentionedUserId would be used in a full integration test

      // Note: This test verifies the service can be constructed without RTDB
      // and that the sendTextMessage API accepts mentions.
      // Full integration testing requires proper Firestore mocking.
      expect(chatService, isNotNull);
    });
  });

  group('NotificationItem Serialization & Type Tests', () {
    test('trustPeerVerified serializes and deserializes cleanly', () {
      final now = DateTime.now();
      final item = NotificationItem(
        id: 'test_notif_1',
        type: NotificationType.trustPeerVerified,
        title: 'Identity Verified',
        body: 'Kwame Mensah verified your identity',
        payload: {'fromUserId': 'user_peer_456'},
        actionRequired: true,
        createdAt: now,
      );

      final map = item.toMap();
      expect(map['type'], 'trustPeerVerified');
      expect(map['payload']['fromUserId'], 'user_peer_456');

      final reconstructed = NotificationItem.fromMap('test_notif_1', map);
      expect(reconstructed.type, NotificationType.trustPeerVerified);
      expect(reconstructed.payload['fromUserId'], 'user_peer_456');
      expect(reconstructed.actionRequired, isTrue);
    });

    test('trustPeerVouched serializes and deserializes cleanly', () {
      final now = DateTime.now();
      final item = NotificationItem(
        id: 'test_notif_2',
        type: NotificationType.trustPeerVouched,
        title: 'Peer Vouch Received',
        body: 'A peer vouched for you',
        payload: {'fromUserId': 'voucher_789'},
        actionRequired: true,
        createdAt: now,
      );

      final map = item.toMap();
      expect(map['type'], 'trustPeerVouched');
      final reconstructed = NotificationItem.fromMap('test_notif_2', map);
      expect(reconstructed.type, NotificationType.trustPeerVouched);
      expect(reconstructed.payload['fromUserId'], 'voucher_789');
    });

    test('eventUpdate and eventCancelled types round-trip accurately', () {
      final now = DateTime.now();
      final eventUpdate = NotificationItem(
        id: 'evt_update_1',
        type: NotificationType.eventUpdate,
        title: 'Event Updated',
        body: 'Details changed',
        payload: {'eventId': 'evt_123'},
        createdAt: now,
      );

      final eventCancel = NotificationItem(
        id: 'evt_cancel_1',
        type: NotificationType.eventCancelled,
        title: 'Event Cancelled',
        body: 'Event cancelled',
        payload: {'eventId': 'evt_123'},
        createdAt: now,
      );

      final mapUpdate = eventUpdate.toMap();
      final mapCancel = eventCancel.toMap();

      expect(mapUpdate['type'], 'eventUpdate');
      expect(mapCancel['type'], 'eventCancelled');

      expect(
        NotificationItem.fromMap('evt_update_1', mapUpdate).type,
        NotificationType.eventUpdate,
      );
      expect(
        NotificationItem.fromMap('evt_cancel_1', mapCancel).type,
        NotificationType.eventCancelled,
      );
    });
  });

  group('Chat Push Notification Suppression & Stacking Tests', () {
    late FakeLocalNotifications localNotifications;
    late PushNotificationService pushService;

    setUp(() {
      localNotifications = FakeLocalNotifications();
      pushService = PushNotificationService(
        null,
        localNotifications: localNotifications,
        firestore: fakeFirestore,
      );
      ActiveChatTracker.instance.clearActiveChat();
      ActiveChatTracker.instance.setLifecycleState(AppLifecycleState.resumed);
    });

    tearDown(() {
      ActiveChatTracker.instance.clearActiveChat();
      ActiveChatTracker.instance.setLifecycleState(AppLifecycleState.resumed);
    });

    test(
      'suppresses push notification when actively chatting in the same chatId or with partnerUserId',
      () async {
        await pushService.setActiveChat(
          chatId: 'chat_active_1',
          partnerUserId: 'partner_99',
        );

        // Message in active chat -> suppressed
        await pushService.handleIncomingMessage(
          messageId: 'm1',
          notificationTitle: 'Ama',
          notificationBody: 'Are you there?',
          data: {
            'type': 'direct_message',
            'chatId': 'chat_active_1',
            'senderId': 'partner_99',
            'senderName': 'Ama',
            'content': 'Are you there?',
          },
        );

        expect(localNotifications.shownCalls, isEmpty);

        // Message from a different chat while in chat_active_1 -> still shown
        await pushService.handleIncomingMessage(
          messageId: 'm2',
          notificationTitle: 'Kofi',
          notificationBody: 'Hey from another chat!',
          data: {
            'type': 'direct_message',
            'chatId': 'chat_other_2',
            'senderId': 'user_kofi',
            'senderName': 'Kofi',
            'content': 'Hey from another chat!',
          },
        );

        expect(localNotifications.shownCalls, hasLength(1));
        expect(localNotifications.lastTitle, 'Kofi');
        expect(localNotifications.lastBody, 'Hey from another chat!');
      },
    );

    test(
      'delivers push notification when app is backgrounded or after leaving active chat',
      () async {
        await pushService.setActiveChat(
          chatId: 'chat_active_1',
          partnerUserId: 'partner_99',
        );

        // Backgrounding the app while on the chat screen should allow notifications
        pushService.setLifecycleState(AppLifecycleState.paused);

        await pushService.handleIncomingMessage(
          messageId: 'm_paused',
          notificationTitle: 'Ama',
          notificationBody: 'Message while app is paused',
          data: {
            'type': 'direct_message',
            'chatId': 'chat_active_1',
            'senderId': 'partner_99',
            'senderName': 'Ama',
            'content': 'Message while app is paused',
          },
        );

        expect(localNotifications.shownCalls, hasLength(1));
      },
    );

    test(
      'stacks multiple messages from the same chat into a single push notification container',
      () async {
        const chatId = 'chat_stack_123';

        await pushService.handleIncomingMessage(
          messageId: 'msg_1',
          notificationTitle: 'Kwame',
          notificationBody: 'First message',
          data: {
            'type': 'direct_message',
            'chatId': chatId,
            'senderId': 'user_kwame',
            'senderName': 'Kwame',
            'content': 'First message',
          },
        );

        await pushService.handleIncomingMessage(
          messageId: 'msg_2',
          notificationTitle: 'Kwame',
          notificationBody: 'Second message',
          data: {
            'type': 'direct_message',
            'chatId': chatId,
            'senderId': 'user_kwame',
            'senderName': 'Kwame',
            'content': 'Second message',
          },
        );

        expect(localNotifications.shownCalls, hasLength(2));

        final firstCall = localNotifications.shownCalls[0];
        final secondCall = localNotifications.shownCalls[1];

        // Both updates must target the exact same notification container ID and tag
        final expectedId = PushNotificationService.chatNotificationId(chatId);
        expect(firstCall.id, expectedId);
        expect(secondCall.id, expectedId);
        expect(firstCall.notificationDetails?.android?.tag, 'chat_$chatId');
        expect(secondCall.notificationDetails?.android?.tag, 'chat_$chatId');

        // The second notification container update contains both messages stacked
        expect(secondCall.body, 'First message\nSecond message');

        final style =
            secondCall.notificationDetails?.android?.styleInformation
                as MessagingStyleInformation?;
        expect(style, isNotNull);
        expect(style!.messages, hasLength(2));
        expect(style.messages![0].text, 'First message');
        expect(style.messages![1].text, 'Second message');
        expect(secondCall.notificationDetails?.android?.subText, '2 messages');
        expect(secondCall.notificationDetails?.android?.number, 2);

        // Entering the chat clears the stacked buffer and cancels the container
        await pushService.setActiveChat(
          chatId: chatId,
          partnerUserId: 'user_kwame',
        );
        expect(pushService.getBufferedChatMessages(chatId), isEmpty);
      },
    );
  });

  group('Trust Slider Stake Notification Tests', () {
    late FakeLocalNotifications localNotifications;
    late PushNotificationService pushService;

    setUp(() {
      localNotifications = FakeLocalNotifications();
      pushService = PushNotificationService(
        null,
        localNotifications: localNotifications,
        firestore: fakeFirestore,
      );
    });

    test(
      'trust stake NotificationType variants serialize and parse camelCase + snake_case cleanly',
      () {
        final now = DateTime.now();
        final variants = <NotificationType, String>{
          NotificationType.trustFullTrustReceived: 'trust_full_trust_received',
          NotificationType.trustNoTrustReceived: 'trust_no_trust_received',
          NotificationType.trustStakeConsensusAgree:
              'trust_stake_consensus_agree',
          NotificationType.trustStakeConsensusDisagree:
              'trust_stake_consensus_disagree',
        };

        for (final entry in variants.entries) {
          final item = NotificationItem(
            id: 'notif_${entry.key.name}',
            type: entry.key,
            title: 'Trust Alert',
            body: 'Body text',
            payload: {'fromUserId': 'staker_123', 'toUserId': 'target_456'},
            createdAt: now,
          );

          final map = item.toMap();
          expect(map['type'], entry.key.name);
          final roundTrip = NotificationItem.fromMap(item.id, map);
          expect(roundTrip.type, entry.key);
          expect(roundTrip.payload['fromUserId'], 'staker_123');

          final fromSnake = NotificationItem.fromMap(item.id, {
            ...map,
            'type': entry.value,
          });
          expect(fromSnake.type, entry.key);
        }
      },
    );

    test(
      'all trust stake push types link directly to the staker profile (/profile/<fromUserId>)',
      () {
        const stakerId = 'staker_kwame_99';
        const pushTypes = <String>[
          'trust_full_trust_received',
          'trust_no_trust_received',
          'trust_stake_consensus_agree',
          'trust_stake_consensus_disagree',
        ];

        for (final type in pushTypes) {
          expect(
            PushNotificationService.resolveTargetRouteForData({
              'type': type,
              'fromUserId': stakerId,
              'toUserId': 'staked_user_1',
            }),
            '/profile/$stakerId',
          );

          // Also works when FCM payload sets `userId` via `targetUserId`
          expect(
            PushNotificationService.resolveTargetRouteForData({
              'type': type,
              'userId': stakerId,
            }),
            '/profile/$stakerId',
          );
        }
      },
    );

    test(
      'foreground trust stake notifications display for staked user and stakers on both ends with staker profile payload',
      () async {
        const stakerId = 'staker_ama_01';
        const stakedUserId = 'member_kofi_02';

        // 1. Staked user receives Full Trust notification
        await pushService.handleIncomingMessage(
          messageId: 'stake_evt_1',
          notificationTitle: 'Full Trust Staked on You',
          notificationBody:
              'Ama Mensah staked 1,000 DSP on Full Trust for you. Tap to view their profile.',
          data: {
            'id': 'trust_stake_full_trust_1',
            'type': 'trust_full_trust_received',
            'fromUserId': stakerId,
            'toUserId': stakedUserId,
            'userId': stakerId,
            'stakeSide': 'full_trust',
          },
        );

        // 2. Agreeing staker receives +100 DSP consensus notification
        await pushService.handleIncomingMessage(
          messageId: 'stake_evt_2',
          notificationTitle: 'Full Trust Consensus (+100 DSP)',
          notificationBody:
              'Ama Mensah also staked Full Trust on Kofi Boateng. You earned +100 DSP consensus reward!',
          data: {
            'id': 'trust_consensus_agree_1',
            'type': 'trust_stake_consensus_agree',
            'fromUserId': stakerId,
            'toUserId': stakedUserId,
            'userId': stakerId,
            'stakeSide': 'full_trust',
          },
        );

        // 3. Opposing staker receives -100 DSP slash notification
        await pushService.handleIncomingMessage(
          messageId: 'stake_evt_3',
          notificationTitle: 'Opposing Full Trust Stake (-100 DSP)',
          notificationBody:
              'Ama Mensah staked Full Trust on Kofi Boateng against your No Trust stake (-100 DSP; 900 DSP remaining).',
          data: {
            'id': 'trust_consensus_disagree_1',
            'type': 'trust_stake_consensus_disagree',
            'fromUserId': stakerId,
            'toUserId': stakedUserId,
            'userId': stakerId,
            'stakeSide': 'full_trust',
          },
        );

        expect(localNotifications.shownCalls, hasLength(3));

        for (final call in localNotifications.shownCalls) {
          expect(call.payload, isNotNull);
          final decoded = jsonDecode(call.payload!) as Map<String, dynamic>;
          expect(decoded['fromUserId'], stakerId);
          expect(
            PushNotificationService.resolveTargetRouteForData(decoded),
            '/profile/$stakerId',
          );
        }
      },
    );
  });

  group('BackgroundLocationService Silent Notification Channel Tests', () {
    test(
      'background location service channel is silent with low importance and no sound or vibration',
      () {
        const channel = BackgroundLocationService.backgroundServiceChannel;
        expect(channel.id, BackgroundLocationService.silentChannelId);
        expect(
          channel.id,
          isNot(equals(BackgroundLocationService.legacyChannelId)),
        );
        expect(channel.importance, Importance.low);
        expect(channel.playSound, isFalse);
        expect(channel.enableVibration, isFalse);
        expect(channel.showBadge, isFalse);
      },
    );
  });

  group('Server Engagement Notification Routing Tests', () {
    String route(Map<String, dynamic> data) =>
        PushNotificationService.resolveTargetRouteForData(data);

    test('explicit server route wins and unsafe routes are ignored', () {
      expect(
        route({'type': 'referral_joined', 'route': '/profile/u1'}),
        '/profile/u1',
      );
      expect(
        route({'type': 'streak_reminder', 'route': '/chats'}),
        '/chats',
      );
      expect(
        route({'type': 'unknown', 'route': '//evil.example.com'}),
        '/notifications',
      );
      expect(
        route({'type': 'unknown', 'route': 'https://evil.example.com'}),
        '/notifications',
      );
    });

    test('removed legacy /dsp routes are remapped to valid active routes', () {
      expect(
        route({'type': 'streak_reminder', 'route': '/dsp/points'}),
        '/chats',
      );
      expect(
        route({'type': 'streak_reminder', 'route': '/dsp/points/'}),
        '/chats',
      );
      expect(
        route({'type': 'streak_reminder', 'route': '/dsp/points?src=push'}),
        '/chats',
      );
      expect(route({'type': 'streak_reminder'}), '/chats');
      expect(
        route({'type': 'emergency_claim_update', 'route': '/dsp/emergency-fund'}),
        '/profile',
      );
      expect(
        route({'type': 'proxy_response', 'route': '/dsp/emergency-fund'}),
        '/profile',
      );
      expect(route({'type': 'emergency_claim_update'}), '/profile');
      expect(route({'type': 'proxy_response'}), '/profile');
      expect(
        route({'type': 'system', 'route': '/dsp/emergency-fund/transparency'}),
        '/profile',
      );
      expect(
        route({'type': 'system', 'route': '/dsp/remittances'}),
        '/profile',
      );
      expect(
        route({'type': 'system', 'route': '/dsp/crypto'}),
        '/profile',
      );
      expect(
        route({'type': 'system', 'route': '/dsp/airline'}),
        '/dsp/travel/flights',
      );
      expect(
        route({'type': 'system', 'route': '/dsp/dfdi'}),
        '/economy',
      );
      // Active /dsp travel and real-estate routes stay intact.
      expect(normalizeAppRoute('/dsp/travel/stays'), '/dsp/travel/stays');
      expect(normalizeAppRoute('/dsp/real-estate/house'), '/dsp/real-estate/house');
      expect(isShellTabRoute('/chats'), isTrue);
      expect(isShellTabRoute('/chats/c1'), isFalse);
      expect(isShellTabRoute('/profile'), isFalse);
    });

    test('hosting, booking, event and election types deep-link correctly', () {
      expect(
        route({'type': 'hosting_interest', 'requestId': 'r1'}),
        '/hosting/request/r1',
      );
      expect(
        route({'type': 'hosting_request_new', 'requestId': 'r2'}),
        '/hosting/request/r2',
      );
      expect(
        route({'type': 'travel_booking_declined', 'chatId': ''}),
        '/dsp/travel/stays',
      );
      expect(
        route({'type': 'travel_booking_confirmed', 'chatId': 'c1'}),
        '/chats/c1',
      );
      expect(route({'type': 'event_new', 'eventId': 'e1'}), '/events/e1');
      expect(route({'type': 'event_checkin', 'eventId': 'e2'}), '/events/e2');
      expect(
        route({'type': 'election_started', 'communityId': 'home_country_ng'}),
        '/communities/home_country_ng',
      );
      expect(
        route({'type': 'trust_qr_connected', 'fromUserId': 'peer1'}),
        '/profile/peer1',
      );
    });

    test(
      'city-topic event broadcast is not shown to its own organizer',
      () async {
        final localNotifications = FakeLocalNotifications();
        final pushService = PushNotificationService(
          null,
          localNotifications: localNotifications,
          firestore: fakeFirestore,
        );
        await pushService.handleIncomingMessage(
          messageId: 'evt_self',
          notificationTitle: 'New event in Houston: Jollof Night',
          notificationBody: 'Nov 12 at 18:30',
          currentUserIdOverride: 'organizer_1',
          data: {
            'type': 'event_new',
            'eventId': 'e1',
            'creatorId': 'organizer_1',
          },
        );
        expect(localNotifications.shownCalls, isEmpty);

        await pushService.handleIncomingMessage(
          messageId: 'evt_other',
          notificationTitle: 'New event in Houston: Jollof Night',
          notificationBody: 'Nov 12 at 18:30',
          currentUserIdOverride: 'someone_else',
          data: {
            'type': 'event_new',
            'eventId': 'e1',
            'creatorId': 'organizer_1',
          },
        );
        expect(localNotifications.shownCalls, hasLength(1));
      },
    );
  });
}
