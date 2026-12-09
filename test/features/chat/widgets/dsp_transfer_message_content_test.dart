import 'package:diaspora_nearby/features/chat/models/chat.dart';
import 'package:diaspora_nearby/features/chat/models/message.dart';
import 'package:diaspora_nearby/features/chat/repository/chat_repository.dart';
import 'package:diaspora_nearby/features/chat/screens/chats_list_screen.dart';
import 'package:diaspora_nearby/features/chat/widgets/message_content/dsp_transfer_message_content.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('Diaspora AI Agent Welcome, Pinning & Location Distribution Card', () {
    test('local AI welcome message is consumer-focused with zero crypto or wallet copy', () {
      final text = ChatsListScreen.buildLocalAiAgentWelcomeText();
      expect(text, contains('Diaspora AI Agent'));
      expect(text, contains('Discover'));
      expect(text, isNot(contains(r'$DIASPORA')));
      expect(text.toLowerCase(), isNot(contains('wallet')));
      expect(text.toLowerCase(), isNot(contains('crypto')));
      expect(text, isNot(contains('TGE')));

      final actions = ChatsListScreen.buildLocalWelcomeAiActions();
      expect(actions.any((a) => a['route'] == '/nearby'), isTrue);
      expect(actions.any((a) => a['route'] == '/radio'), isTrue);
      expect(actions.any((a) => a['route'] == '/dsp/points'), isFalse);
      expect(actions.any((a) => a['route'] == '/dsp/crypto'), isFalse);
    });

    test('AI Agent chat pinned by default sorts to top and drops below newer chats when unpinned', () {
      final aiChatPinned = Chat(
        id: 'ai_agent_user_1',
        type: 'direct',
        name: 'Diaspora AI',
        participants: const ['user_1', 'diaspora_ai_agent'],
        createdAt: 1000,
        updatedAt: 1000,
        isPinned: true,
      );

      final newerPeerChat = Chat(
        id: 'direct_peer_1',
        type: 'direct',
        name: 'Ama',
        participants: const ['user_1', 'user_2'],
        createdAt: 2000,
        updatedAt: 5000,
        isPinned: false,
      );

      final listWhenPinned = <Chat>[newerPeerChat, aiChatPinned]..sort(ChatRepository.compareChatsByLatest);
      expect(listWhenPinned.first.id, 'ai_agent_user_1');

      final aiChatUnpinned = aiChatPinned.withUserPreferences({'pinned': false});
      expect(aiChatUnpinned.isPinned, isFalse);

      final listWhenUnpinned = <Chat>[aiChatUnpinned, newerPeerChat]..sort(ChatRepository.compareChatsByLatest);
      expect(listWhenUnpinned.first.id, 'direct_peer_1');
    });

    testWidgets('DSPTransferMessageContent renders neutral Community Activity fallback without crypto copy', (
      WidgetTester tester,
    ) async {
      final message = Message(
        id: 'msg_legacy_1',
        chatId: 'chat_ai_1',
        senderId: 'diaspora_ai_agent',
        senderName: 'Diaspora AI',
        content: 'Legacy activity',
        timestamp: DateTime.now().millisecondsSinceEpoch,
        type: 'dsp_transfer',
        status: 'sent',
        metadata: const {
          'isAiAgent': true,
          'amount': 10000,
        },
      );

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: DSPTransferMessageContent(message: message, isOwn: false),
            ),
          ),
        ),
      );

      expect(find.text('Community Activity'), findsOneWidget);
      expect(find.textContaining(r'$DIASPORA'), findsNothing);
      expect(find.textContaining('basescan'), findsNothing);
      expect(find.textContaining('Wallet'), findsNothing);
    });
  });
}
