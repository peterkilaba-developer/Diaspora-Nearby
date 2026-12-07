import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons/lucide_icons.dart';

import 'package:go_router/go_router.dart';
import 'package:diaspora_nearby/features/discovery/services/discovery_service.dart';
import 'package:diaspora_nearby/features/shared/widgets/user_card.dart';
import 'package:diaspora_nearby/features/profile/models/profile_data.dart';
import 'package:diaspora_nearby/features/auth/repository/auth_repository.dart';
import 'package:diaspora_nearby/features/profile/repository/profile_repository.dart';
import 'package:diaspora_nearby/features/chat/screens/chats_list_screen.dart';
import 'package:diaspora_nearby/features/dsp/services/exploration_registry.dart';
import 'package:diaspora_nearby/features/dsp/services/points_service.dart';
import 'package:diaspora_nearby/features/dsp/widgets/exploration_tracker.dart';
import 'package:diaspora_nearby/features/sharing/services/sharing_service.dart';
import 'package:diaspora_nearby/theme/app_theme.dart';
import 'package:diaspora_nearby/core/localization/app_localizations.dart';

// Providers

final nearbyUsersStreamProvider = StreamProvider<List<ProfileData>>((ref) {
  final profileRepo = ref.read(profileRepositoryProvider);
  return DiscoveryService().getUsersNearby().map((users) {
    return users
        .map((json) {
          final profile = ProfileData.fromJson(json);
          if (profile.uid != null &&
              profile.uid!.isNotEmpty &&
              !profile.isAiAgent) {
            profileRepo.cacheProfile(profile.uid!, profile);
          }
          return profile;
        })
        .where((profile) => !profile.isAiAgent)
        .toList(growable: false);
  });
});

class DiscoveryScreen extends ConsumerStatefulWidget {
  const DiscoveryScreen({super.key});

  @override
  ConsumerState<DiscoveryScreen> createState() => _DiscoveryScreenState();
}

class _DiscoveryScreenState extends ConsumerState<DiscoveryScreen> {
  @override
  void initState() {
    super.initState();
    unawaited(_trackExploration());
  }

  Future<void> _trackExploration() async {
    final user = ref.read(authRepositoryProvider).currentUser;
    if (user != null) {
      final rewarded = await ref
          .read(pointsServiceProvider)
          .trackExplorationReward(user.uid, ExplorationAction.discoveryExplore);
      if (rewarded && mounted) {
        showExplorationRewardToast(context);
      }
    }
  }

  Future<void> _shareCityRollCall({
    required String homeCountry,
    String? hostCity,
    required bool viaWhatsApp,
  }) async {
    String? referralCode;
    final user = ref.read(authRepositoryProvider).currentUser;
    if (user != null) {
      try {
        referralCode = await ref
            .read(pointsServiceProvider)
            .getReferralCode(user.uid);
      } catch (_) {}
    }

    if (viaWhatsApp) {
      await SharingService.instance.shareCityRollCallToWhatsApp(
        homeCountry: homeCountry,
        hostCity: hostCity,
        referralCode: referralCode,
      );
    } else {
      await SharingService.instance.shareCityRollCallAnywhere(
        homeCountry: homeCountry,
        hostCity: hostCity,
        referralCode: referralCode,
      );
    }
  }

  Widget _buildResults(
    BuildContext context,
    List<ProfileData> rawUsers,
    Set<String> activeChatUserIds,
    String homeCountry,
    String? hostCity,
  ) {
    final users = rawUsers
        .where(
          (user) => !user.isAiAgent && !activeChatUserIds.contains(user.uid),
        )
        .toList();

    if (users.isEmpty) {
      final allConnected = rawUsers.isNotEmpty && activeChatUserIds.isNotEmpty;

      if (allConnected) {
        return Center(
          child: Padding(
            padding: const EdgeInsets.all(24.0),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(
                  LucideIcons.messagesSquare,
                  size: 48,
                  color: Theme.of(context).colorScheme.primary,
                ),
                const SizedBox(height: 16),
                Text(
                  AppLocalizations.tr(ref, 'All Nearby Members Connected'),
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.bold,
                  ),
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 8),
                Text(
                  AppLocalizations.tr(
                    ref,
                    'You are already in active chats with all nearby community members in your area.',
                  ),
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Theme.of(context).hintColor),
                ),
                const SizedBox(height: 16),
                ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xFF25D366),
                    foregroundColor: Colors.white,
                    elevation: 0,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 20,
                      vertical: 12,
                    ),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                  onPressed: () => _shareCityRollCall(
                    homeCountry: homeCountry,
                    hostCity: hostCity,
                    viaWhatsApp: true,
                  ),
                  icon: const Icon(LucideIcons.messageCircle, size: 18),
                  label: Text(
                    AppLocalizations.tr(
                      ref,
                      'Invite More Neighbors on WhatsApp',
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                TextButton.icon(
                  onPressed: () => context.go('/chats'),
                  icon: const Icon(LucideIcons.messageSquare, size: 18),
                  label: Text(AppLocalizations.tr(ref, 'View Active Chats')),
                ),
              ],
            ),
          ),
        );
      }

      final cleanCity = (hostCity ?? '').trim();
      final hasCity = cleanCity.isNotEmpty;
      final headline = hasCity
          ? AppLocalizations.tr(
              ref,
              'Start the $homeCountry Roll-Call in $cleanCity',
            )
          : AppLocalizations.tr(
              ref,
              'Invite Neighbors From $homeCountry Nearby',
            );
      final bodyCopy = hasCity
          ? AppLocalizations.tr(
              ref,
              'No other members from $homeCountry are visible near $cleanCity yet. Drop your city roll-call in your WhatsApp or Facebook group so neighbors from home can connect with you.',
            )
          : AppLocalizations.tr(
              ref,
              'No other members from $homeCountry are visible nearby yet. Share your roll-call link in your WhatsApp or Facebook group so compatriots near you can join.',
            );

      return Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
          child: Container(
            width: double.infinity,
            constraints: const BoxConstraints(maxWidth: 420),
            padding: const EdgeInsets.all(20),
            decoration: AppTheme.cardDecoration(context),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 56,
                  height: 56,
                  decoration: BoxDecoration(
                    color: AppTheme.accent.withValues(alpha: 0.14),
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(
                    LucideIcons.mapPin,
                    size: 28,
                    color: AppTheme.accent,
                  ),
                ),
                const SizedBox(height: 16),
                Text(
                  headline,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.bold,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  bodyCopy,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 14,
                    height: 1.45,
                    color: Theme.of(context).hintColor,
                  ),
                ),
                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: const Color(0xFF25D366),
                      foregroundColor: Colors.white,
                      elevation: 0,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    onPressed: () => _shareCityRollCall(
                      homeCountry: homeCountry,
                      hostCity: hostCity,
                      viaWhatsApp: true,
                    ),
                    icon: const Icon(LucideIcons.messageCircle, size: 18),
                    label: Text(
                      AppLocalizations.tr(
                        ref,
                        'Share City Roll-Call on WhatsApp',
                      ),
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  height: 44,
                  child: TextButton.icon(
                    style: TextButton.styleFrom(
                      backgroundColor: AppTheme.accent.withValues(alpha: 0.12),
                      foregroundColor: Theme.of(context).colorScheme.onSurface,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    onPressed: () => _shareCityRollCall(
                      homeCountry: homeCountry,
                      hostCity: hostCity,
                      viaWhatsApp: false,
                    ),
                    icon: const Icon(LucideIcons.share2, size: 16),
                    label: Text(
                      AppLocalizations.tr(ref, 'Share in Facebook / Other Apps'),
                    ),
                  ),
                ),
                const SizedBox(height: 8),
                TextButton.icon(
                  onPressed: () {
                    ref.invalidate(nearbyUsersStreamProvider);
                  },
                  icon: const Icon(LucideIcons.refreshCw, size: 16),
                  label: Text(AppLocalizations.tr(ref, 'Refresh Location')),
                ),
              ],
            ),
          ),
        ),
      );
    }

    return ListView.separated(
      padding: const EdgeInsets.all(8),
      itemCount: users.length,
      separatorBuilder: (context, index) => const SizedBox(height: 12),
      itemBuilder: (context, index) {
        final user = users[index];
        return UserCardView(
          user: user,
          onNameTap: () => context.push('/profile/${user.uid}'),
          onChatTap: () => context.push('/chat/direct/${user.uid}'),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final nearbyUsersAsync = ref.watch(nearbyUsersStreamProvider);
    final userProfileAsync = ref.watch(userProfileProvider);
    final chatsAsync = ref.watch(userChatsStreamProvider);
    final currentUser = ref.watch(authRepositoryProvider).currentUser;

    final userProfile = userProfileAsync.value;
    final homeCountry = userProfile?.homeCountry ?? 'your home country';
    final hostCity =
        userProfile?.currentLocation?.city ?? userProfile?.hostLocation.city;

    final Set<String> activeChatUserIds = {};
    if (currentUser != null && chatsAsync.value != null) {
      for (final chat in chatsAsync.value!) {
        if (chat.isDirect) {
          final otherId = chat.getOtherParticipantId(currentUser.uid);
          if (otherId != null && otherId.isNotEmpty) {
            activeChatUserIds.add(otherId);
          }
        }
      }
    }

    return Column(
      children: [
        Expanded(
          child: nearbyUsersAsync.when(
            skipLoadingOnRefresh: true,
            skipLoadingOnReload: true,
            data: (rawUsers) => _buildResults(
              context,
              rawUsers,
              activeChatUserIds,
              homeCountry,
              hostCity,
            ),
            loading: () {
              final cachedRaw = DiscoveryService().cachedNearbyUsers;
              if (cachedRaw != null) {
                final parsed = cachedRaw
                    .map(ProfileData.fromJson)
                    .toList(growable: false);
                return _buildResults(
                  context,
                  parsed,
                  activeChatUserIds,
                  homeCountry,
                  hostCity,
                );
              }
              return const Center(child: CircularProgressIndicator());
            },
            error: (err, stack) => Center(child: Text('Error: $err')),
          ),
        ),
      ],
    );
  }
}
