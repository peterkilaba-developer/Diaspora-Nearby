import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:go_router/go_router.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:diaspora_nearby/features/profile/models/profile_data.dart';
import 'package:diaspora_nearby/features/dsp/providers/referral_provider.dart';
import 'features/shared/screens/user_permissions_screen.dart';
import 'features/auth/screens/phone_auth_screen.dart';
import 'features/auth/screens/otp_verification_screen.dart';
import 'features/auth/screens/banned_screen.dart';
import 'features/auth/repository/auth_repository.dart';
import 'features/profile/repository/profile_repository.dart';
import 'features/profile/screens/profile_setup_screen.dart';
import 'features/profile/screens/user_profile_screen.dart';
import 'features/chat/screens/chats_list_screen.dart';
import 'features/chat/screens/chat_screen.dart';
import 'features/chat/screens/group_info_screen.dart';
import 'features/chat/screens/organization_info_screen.dart';

import 'features/chat/screens/forward_chat_selection_screen.dart';
import 'features/chat/screens/start_direct_chat_screen.dart';
import 'features/community/screens/communities_screen.dart';
import 'features/community/screens/community_members_screen.dart';
import 'package:diaspora_nearby/features/auth/services/session_service.dart';
import 'package:diaspora_nearby/features/community/models/community_data.dart';
import 'package:diaspora_nearby/features/chat/models/message.dart';
import 'features/events/screens/events_screen.dart';
import 'features/events/screens/event_detail_screen.dart';
import 'features/events/screens/create_event_screen.dart';
import 'features/events/screens/qr_attendance_screen.dart';
import 'package:diaspora_nearby/features/events/screens/event_attendees_screen.dart';
import 'package:diaspora_nearby/features/events/screens/organizer_events_screen.dart';
import 'features/radio/screens/radio_screen.dart';
import 'features/shared/screens/scaffold_with_nav_bar.dart';
import 'features/shared/screens/splash_screen.dart';
import 'package:diaspora_nearby/features/events/models/event_data.dart';
import 'package:diaspora_nearby/features/admin_dashboard/screens/admin_dashboard_screen.dart';
import 'package:diaspora_nearby/features/admin_dashboard/screens/admin_overview_screen.dart';
import 'package:diaspora_nearby/features/admin_dashboard/screens/admin_users_screen.dart';
import 'package:diaspora_nearby/features/admin_dashboard/screens/admin_communities_screen.dart';
import 'package:diaspora_nearby/features/admin_dashboard/screens/admin_chamber_requests_screen.dart';
import 'package:diaspora_nearby/features/organization/screens/organizations_list_screen.dart';
import 'package:diaspora_nearby/features/organization/screens/organization_management_screen.dart';
import 'package:diaspora_nearby/features/organization/screens/organization_detail_screen.dart';
import 'features/shared/screens/error_screen.dart';
import 'features/home/screens/home_screen.dart';
import 'features/dsp/screens/economy_hub_screen.dart';
import 'features/travel/screens/flight_search_screen.dart';
import 'features/travel/screens/hotel_search_screen.dart';
import 'features/travel/screens/stay_search_screen.dart';
import 'features/travel/screens/car_rental_search_screen.dart';
import 'features/travel/models/peer_listing.dart';
import 'features/travel/screens/peer_listing_detail_screen.dart';
import 'features/travel/services/peer_listing_repository.dart';
import 'features/community/repository/community_repository.dart';
import 'features/settings/screens/settings_screen.dart';
import 'features/sharing/screens/share_chat_selection_screen.dart';
import 'features/sharing/services/share_receiver_service.dart';
import 'features/marketplace/screens/marketplace_screen.dart';
import 'features/marketplace/screens/create_listing_screen.dart';
import 'features/marketplace/models/marketplace_listing.dart';
import 'features/marketplace/screens/listing_detail_screen.dart';
import 'features/marketplace/screens/my_listings_screen.dart';
import 'features/marketplace/screens/saved_listings_screen.dart';
import 'features/marketplace/screens/compatible_parts_screen.dart';
import 'features/hosting/screens/hosting_request_detail_screen.dart';
import 'features/notifications/screens/notifications_screen.dart';
import 'features/real_estate/models/real_estate_listing.dart';
import 'features/real_estate/screens/real_estate_search_screen.dart';
import 'features/real_estate/screens/real_estate_detail_screen.dart';
import 'features/real_estate/screens/create_real_estate_listing_screen.dart';
import 'features/real_estate/services/real_estate_repository.dart';

// [PERF] Cache permission status in memory so route redirects are 100% synchronous
PermissionStatus? _cachedPermissionStatus;
DateTime _lastPermissionCheck = DateTime(2000);
final Set<String> _verifyingUids = <String>{};

/// Pre-warms or refreshes the cached location permission status in the background.
Future<void> warmPermissionCache() async {
  if (kIsWeb) return;
  try {
    _cachedPermissionStatus = await Permission.location.status;
    _lastPermissionCheck = DateTime.now();
  } catch (_) {}
}

/// Call this to force the router to re-check permissions on the next navigation.
/// Used by the permissions screen after the user grants all permissions.
void invalidatePermissionCache({bool assumeGranted = true}) {
  if (assumeGranted) {
    _cachedPermissionStatus = PermissionStatus.granted;
    _lastPermissionCheck = DateTime.now();
  } else {
    _cachedPermissionStatus = null;
    _lastPermissionCheck = DateTime(2000);
  }
  unawaited(warmPermissionCache());
}

Future<void> _verifyAndCacheProfileInBackground(Ref ref, String uid) async {
  if (_verifyingUids.contains(uid)) return;
  _verifyingUids.add(uid);
  try {
    final exists = await ref.read(profileRepositoryProvider).profileExists(uid);
    if (exists) {
      await ref.read(sessionServiceProvider).setUserCached(uid);
      ref.read(profileRepositoryProvider).invalidateProfileCache(uid);
      ref.invalidate(userProfileProvider);
    }
  } catch (_) {
  } finally {
    _verifyingUids.remove(uid);
  }
}

final _rootNavigatorKey = GlobalKey<NavigatorState>();

final routerNotifierProvider = Provider<RouterNotifier>((ref) {
  return RouterNotifier(ref);
});

class RouterNotifier extends ChangeNotifier {
  final Ref _ref;

  RouterNotifier(this._ref) {
    _ref.listen<AsyncValue<User?>>(
      authStateProvider,
      (prev, next) {
        if ((prev?.isLoading ?? false) != next.isLoading ||
            (prev?.hasError ?? false) != next.hasError ||
            prev?.value?.uid != next.value?.uid) {
          notifyListeners();
        }
      },
    );
    _ref.listen<AsyncValue<ProfileData?>>(
      userProfileProvider,
      (prev, next) {
        final prevProfile = prev?.value;
        final nextProfile = next.value;
        final loadingChanged = (prev?.isLoading ?? false) != next.isLoading;
        final errorChanged = (prev?.hasError ?? false) != next.hasError;
        final presenceChanged = (prevProfile == null) != (nextProfile == null);
        final firstNameChanged =
            (prevProfile?.firstName.isNotEmpty ?? false) !=
            (nextProfile?.firstName.isNotEmpty ?? false);
        final membershipsChanged =
            (prevProfile?.communityMemberships?.isNotEmpty ?? false) !=
            (nextProfile?.communityMemberships?.isNotEmpty ?? false);
        final bannedChanged = prevProfile?.isBanned != nextProfile?.isBanned;

        if (loadingChanged ||
            errorChanged ||
            presenceChanged ||
            firstNameChanged ||
            membershipsChanged ||
            bannedChanged) {
          notifyListeners();
        }
      },
    );
  }
}

/// Remaps legacy routes removed for store compliance so stale push
/// notifications, old Firestore notification docs, or deep links never land on
/// [ErrorScreen].
String? remapLegacyRoute(String location) {
  final uri = Uri.tryParse(location.trim());
  if (uri == null) return null;
  final path = uri.path.length > 1 && uri.path.endsWith('/')
      ? uri.path.substring(0, uri.path.length - 1)
      : uri.path;
  switch (path) {
    case '/dsp/points':
      return '/chats';
    case '/dsp/emergency-fund':
    case '/dsp/emergency-fund/transparency':
    case '/dsp/remittances':
    case '/dsp/crypto':
      return '/profile';
    case '/dsp/airline':
      return '/dsp/travel/flights';
    case '/dsp/dfdi':
      return '/economy';
    default:
      return null;
  }
}

/// Normalizes an incoming deep-link or notification route, mapping any removed
/// legacy path to its safe replacement while preserving valid routes verbatim.
String normalizeAppRoute(String location) {
  return remapLegacyRoute(location) ?? location;
}

/// Returns true if [location] targets a top-level shell tab route that should
/// be navigated with `go()` rather than `push()`.
bool isShellTabRoute(String location) {
  final uri = Uri.tryParse(location.trim());
  if (uri == null) return false;
  final path = uri.path.length > 1 && uri.path.endsWith('/')
      ? uri.path.substring(0, uri.path.length - 1)
      : uri.path;
  return path == '/' ||
      path == '/chats' ||
      path == '/communities' ||
      path == '/nearby' ||
      path == '/radio' ||
      path == '/events';
}

final routerProvider = Provider<GoRouter>((ref) {
  final notifier = ref.watch(routerNotifierProvider);

  return GoRouter(
    navigatorKey: _rootNavigatorKey,
    refreshListenable: notifier,
    initialLocation: '/auth/phone',
    errorBuilder: (context, state) => ErrorScreen(
      message: state.error?.toString() ?? 'Unable to open that screen.',
    ),
    redirect: (context, state) {
      // [PERF] 100% synchronous redirect — zero platform-channel or Firestore
      // awaits on the critical navigation path.
      final referralCode =
          state.uri.queryParameters['code'] ?? state.uri.queryParameters['ref'];
      if (referralCode != null && referralCode.isNotEmpty) {
        ref.read(pendingReferralCodeProvider.notifier).set(referralCode);
      }

      final legacyRedirect = remapLegacyRoute(state.uri.path);
      if (legacyRedirect != null) {
        return legacyRedirect;
      }

      final authState = ref.read(authStateProvider);
      final userProfileAsync = ref.read(userProfileProvider);
      final currentUser =
          authState.value ?? ref.read(authRepositoryProvider).currentUser;

      final isAuthenticated = currentUser != null;
      final cachedProfile = isAuthenticated
          ? ref.read(profileRepositoryProvider).getCachedProfile(currentUser.uid)
          : null;
      final canUseCachedSession =
          isAuthenticated &&
          (cachedProfile != null ||
              ref.read(sessionServiceProvider).isUserCached(currentUser.uid));

      final isAuthRoute = state.matchedLocation.startsWith('/auth');

      final isBootstrapping =
          state.matchedLocation == '/' ||
          state.matchedLocation.startsWith('/auth') ||
          state.matchedLocation == '/splash';

      if (state.matchedLocation.startsWith('/error')) return null;

      if (authState.hasError) {
        final error = authState.error;
        return '/error?message=${Uri.encodeComponent(error.toString())}';
      }

      final shouldWaitForProfile =
          isBootstrapping ||
          state.matchedLocation == '/chats' ||
          state.matchedLocation == '/permissions';

      if ((authState.isLoading && currentUser == null) ||
          (shouldWaitForProfile &&
              userProfileAsync.isLoading &&
              !canUseCachedSession)) {
        return '/splash';
      }

      if (!isAuthenticated && !isAuthRoute) {
        return '/auth/phone';
      }

      if (isAuthenticated) {
        final user = currentUser;
        final profile = userProfileAsync.value ?? cachedProfile;

        // --- PERMISSION ENFORCEMENT (Synchronous via pre-warmed memory cache) ---
        if (!kIsWeb && state.matchedLocation != '/permissions') {
          final now = DateTime.now();
          if (_cachedPermissionStatus == null ||
              now.difference(_lastPermissionCheck) >
                  const Duration(seconds: 30)) {
            _lastPermissionCheck = now;
            unawaited(warmPermissionCache());
          }
          if (_cachedPermissionStatus != null &&
              !_cachedPermissionStatus!.isGranted &&
              !_cachedPermissionStatus!.isLimited) {
            return '/permissions';
          }
        }

        if (isAuthRoute &&
            state.matchedLocation != '/auth/otp' &&
            state.matchedLocation != '/profile-setup' &&
            state.matchedLocation != '/chats') {
          final hasLoadedProfile =
              profile != null && profile.firstName.isNotEmpty;
          final uidExists = hasLoadedProfile || canUseCachedSession;

          if (!uidExists) {
            unawaited(_verifyAndCacheProfileInBackground(ref, user.uid));
            return '/profile-setup';
          }

          if (hasLoadedProfile) {
            unawaited(ref.read(sessionServiceProvider).setUserCached(user.uid));
          }
          return '/chats';
        }

        if (state.matchedLocation == '/profile-setup' && profile != null) {
          if (profile.firstName.isEmpty) {
            if (canUseCachedSession) {
              ref
                  .read(profileRepositoryProvider)
                  .invalidateProfileCache(user.uid);
              Future.microtask(() => ref.invalidate(userProfileProvider));
              return '/chats';
            }
            unawaited(_verifyAndCacheProfileInBackground(ref, user.uid));
            return null;
          }

          if (profile.communityMemberships == null ||
              profile.communityMemberships!.isEmpty) {
            return null;
          }

          return '/chats';
        }

        if (profile?.isBanned == true) {
          return state.matchedLocation == '/banned' ? null : '/banned';
        }

        if ((state.matchedLocation == '/' ||
            (state.matchedLocation.startsWith('/auth') &&
                state.matchedLocation != '/auth/otp') ||
            state.matchedLocation == '/splash')) {
          final hasMemberships =
              (profile?.communityMemberships != null &&
                  profile!.communityMemberships!.isNotEmpty) ||
              canUseCachedSession;

          if (!hasMemberships) {
            unawaited(_verifyAndCacheProfileInBackground(ref, user.uid));
            return '/profile-setup';
          }
          return '/chats';
        }

        final isProfileIncomplete =
            profile != null &&
            profile.firstName.isEmpty &&
            (profile.communityMemberships == null ||
                profile.communityMemberships!.isEmpty);

        if (state.matchedLocation != '/profile-setup' &&
            state.matchedLocation != '/permissions' &&
            !state.matchedLocation.startsWith('/auth') &&
            !userProfileAsync.isLoading &&
            !userProfileAsync.hasError &&
            (profile == null || isProfileIncomplete)) {
          if (canUseCachedSession) {
            if (isProfileIncomplete) {
              ref
                  .read(profileRepositoryProvider)
                  .invalidateProfileCache(user.uid);
              Future.microtask(() => ref.invalidate(userProfileProvider));
            }
          } else {
            unawaited(_verifyAndCacheProfileInBackground(ref, user.uid));
            return '/profile-setup';
          }
        }
      }

      return null;
    },
    routes: [
      GoRoute(
        path: '/splash',
        builder: (context, state) => const SplashScreen(),
      ),

      GoRoute(
        path: '/error',
        builder: (context, state) {
          final msg = state.uri.queryParameters['message'];
          return ErrorScreen(message: msg);
        },
      ),

      GoRoute(
        path: '/banned',
        builder: (context, state) => const BannedScreen(),
      ),

      GoRoute(
        path: '/permissions',
        builder: (context, state) => UserPermissionsScreen(
          isReviewMode: state.uri.queryParameters['review'] == '1',
        ),
      ),

      // Profile Setup (No Shell)
      GoRoute(
        path: '/profile-setup',
        builder: (context, state) => const ProfileSetupScreen(),
      ),

      // Auth Routes (No Shell)
      GoRoute(
        path: '/auth/phone',
        builder: (context, state) => const PhoneAuthScreen(),
      ),
      GoRoute(
        path: '/auth/otp',
        builder: (context, state) {
          final extras = state.extra is Map<String, dynamic>
              ? state.extra as Map<String, dynamic>
              : <String, dynamic>{};
          return OTPVerificationScreen(
            verificationId: (extras['verificationId'] as String?) ?? '',
            phoneNumber: (extras['phoneNumber'] as String?) ?? '',
            isWhatsApp: extras['isWhatsApp'] as bool? ?? false,
          );
        },
      ),

      // Redirect /download and /invite to home (For Invite Links)
      GoRoute(
        path: '/download',
        redirect: (context, state) => '/',
        builder: (context, state) => const SplashScreen(),
      ),
      GoRoute(
        path: '/invite',
        redirect: (context, state) => '/',
        builder: (context, state) => const SplashScreen(),
      ),

      GoRoute(
        path: '/communities/:id',
        redirect: (context, state) {
          final id = state.pathParameters['id'];
          return '/communities/$id/members';
        },
        builder: (context, state) => const SplashScreen(),
      ),

      // Share Destination Route
      GoRoute(
        name: 'share_destination',
        path: '/share',
        parentNavigatorKey: _rootNavigatorKey,
        redirect: (context, state) {
          final files = ShareReceiverService.extractSharedFiles(
            state.extra,
            fallback: ref.read(shareReceiverServiceProvider).pendingSharedFiles,
          );
          if (files.isEmpty) {
            return '/chats';
          }
          return null;
        },
        builder: (context, state) {
          final files = ShareReceiverService.extractSharedFiles(
            state.extra,
            fallback: ref.read(shareReceiverServiceProvider).pendingSharedFiles,
          );
          return ShareChatSelectionScreen(sharedFiles: files);
        },
      ),

      // Organizations List Screen
      GoRoute(
        path: '/organizations',
        builder: (context, state) => const OrganizationsListScreen(),
      ),

      // Organization Management Route
      GoRoute(
        path: '/organization/manage',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final orgId = state.uri.queryParameters['orgId'];
          return OrganizationManagementScreen(initialOrgId: orgId);
        },
      ),

      // Organization Detail Route
      GoRoute(
        path: '/organization/:orgId',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final orgId = state.pathParameters['orgId']!;
          final extra = state.extra as Map<String, dynamic>?;
          return OrganizationDetailScreen(orgId: orgId, initialData: extra);
        },
      ),

      // Notifications Hub
      GoRoute(
        path: '/notifications',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) => const NotificationsScreen(),
      ),

      // Hosting Request Detail (from push notification)
      GoRoute(
        path: '/hosting/request/:requestId',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final requestId = state.pathParameters['requestId']!;
          return HostingRequestDetailScreen(requestId: requestId);
        },
      ),

      // Main App Shell - 5 Tabs
      StatefulShellRoute.indexedStack(
        builder: (context, state, navigationShell) {
          return ScaffoldWithNavBar(navigationShell: navigationShell);
        },
        branches: [
          // 0: Chats
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/chats',
                builder: (context, state) => const ChatsListScreen(),
                routes: [
                  GoRoute(
                    path: 'forward_selection',
                    parentNavigatorKey: _rootNavigatorKey,
                    redirect: (context, state) {
                      final extra = state.extra;
                      if (extra is Message || extra is Map) return null;
                      return '/chats';
                    },
                    builder: (context, state) {
                      final extra = state.extra;
                      final message = extra is Message
                          ? extra
                          : Message.fromJson(
                              Map<String, dynamic>.from(extra as Map),
                            );
                      return ForwardChatSelectionScreen(message: message);
                    },
                  ),
                  GoRoute(
                    path: ':chatId',
                    parentNavigatorKey: _rootNavigatorKey,
                    builder: (context, state) {
                      final chatId = state.pathParameters['chatId']!;
                      return ChatScreen(chatId: chatId);
                    },
                    routes: [
                      GoRoute(
                        path: 'info',
                        parentNavigatorKey: _rootNavigatorKey,
                        builder: (context, state) {
                          final chatId = state.pathParameters['chatId']!;
                          final extra = state.extra as Map<String, dynamic>?;
                          final type = extra?['type'] as String? ?? 'group';

                          if (type == 'organization') {
                            return OrganizationInfoScreen(
                              chatId: chatId,
                              orgName: extra?['name'] ?? 'Organization',
                              orgImage: extra?['image'],
                              currentUserId: ref
                                  .read(authRepositoryProvider)
                                  .currentUser!
                                  .uid,
                            );
                          }

                          return GroupInfoScreen(
                            chatId: chatId,
                            groupName: extra?['name'] ?? 'Group Info',
                            groupImage: extra?['image'],
                            currentUserId: ref
                                .read(authRepositoryProvider)
                                .currentUser!
                                .uid,
                            initialEdit: extra?['initialEdit'] == true,
                          );
                        },
                      ),
                    ],
                  ),
                ],
              ),
            ],
          ),

          // 1: Communities
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/communities',
                builder: (context, state) => const CommunitiesScreen(),
                routes: [
                  GoRoute(
                    path: ':communityId/members',
                    parentNavigatorKey: _rootNavigatorKey,
                    pageBuilder: (context, state) {
                      final communityId = state.pathParameters['communityId']!;
                      final communityExtra = state.extra is Community
                          ? state.extra as Community
                          : ref
                                .read(communityRepositoryProvider)
                                .getCachedCommunity(communityId);
                      return MaterialPage(
                        fullscreenDialog: true,
                        child: communityExtra != null
                            ? CommunityMembersScreen(
                                communityId: communityId,
                                community: communityExtra,
                              )
                            : _CommunityMembersLoaderScreen(
                                communityId: communityId,
                              ),
                      );
                    },
                  ),
                ],
              ),
            ],
          ),

          // 2: Nearby (Home)
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/nearby',
                builder: (context, state) => const HomeScreen(),
              ),
            ],
          ),

          // 3: Radio
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/radio',
                builder: (context, state) => const RadioScreen(),
              ),
            ],
          ),

          // 4: Events
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/events',
                builder: (context, state) => const EventsScreen(),
                routes: [
                  GoRoute(
                    path: 'create',
                    parentNavigatorKey: _rootNavigatorKey,
                    builder: (context, state) {
                      final communityId =
                          state.uri.queryParameters['communityId'];
                      final groupId = state.uri.queryParameters['groupId'];
                      return CreateEventScreen(
                        communityId: communityId,
                        groupId: groupId,
                      );
                    },
                  ),
                  GoRoute(
                    path: 'manage',
                    parentNavigatorKey: _rootNavigatorKey,
                    builder: (context, state) => const OrganizerEventsScreen(),
                  ),
                  GoRoute(
                    path: 'edit/:eventId',
                    parentNavigatorKey: _rootNavigatorKey,
                    builder: (context, state) {
                      final eventId = state.pathParameters['eventId'];
                      final eventExtra = state.extra as Event?;
                      return CreateEventScreen(
                        eventToEdit: eventExtra,
                        eventIdToEdit: eventId,
                      );
                    },
                  ),
                  GoRoute(
                    path: ':eventId',
                    parentNavigatorKey: _rootNavigatorKey,
                    builder: (context, state) {
                      final eventId = state.pathParameters['eventId']!;
                      final eventExtra = state.extra as Event?;
                      return EventDetailScreen(
                        eventId: eventId,
                        event: eventExtra,
                      );
                    },
                    routes: [
                      GoRoute(
                        path: 'attendees',
                        parentNavigatorKey: _rootNavigatorKey,
                        pageBuilder: (context, state) {
                          final eventId = state.pathParameters['eventId']!;
                          final eventExtra = state.extra as Event?;
                          return MaterialPage(
                            fullscreenDialog: true,
                            child: EventAttendeesScreen(
                              eventId: eventId,
                              event: eventExtra,
                            ),
                          );
                        },
                      ),
                    ],
                  ),
                  GoRoute(
                    path: 'qr/:eventId',
                    parentNavigatorKey: _rootNavigatorKey,
                    builder: (context, state) {
                      final eventId = state.pathParameters['eventId']!;
                      final extra = state.extra is Map<String, dynamic>
                          ? state.extra as Map<String, dynamic>
                          : <String, dynamic>{};
                      return QRAttendanceScreen(
                        eventId: eventId,
                        eventTitle: (extra['title'] as String?) ?? '',
                        isCreator: (extra['isCreator'] as bool?) ?? false,
                      );
                    },
                  ),
                ],
              ),
            ],
          ),
        ],
      ),
      // Direct chat - creates/gets DM and redirects to chat
      GoRoute(
        path: '/chat/direct/:userId',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final userId = state.pathParameters['userId']!;
          return StartDirectChatScreen(otherUserId: userId);
        },
      ),

      // Legacy removed DSP routes — redirect cleanly so stale notifications or
      // deep links never trigger ErrorScreen.
      GoRoute(
        path: '/dsp/points',
        redirect: (context, state) => '/chats',
      ),
      GoRoute(
        path: '/dsp/emergency-fund',
        redirect: (context, state) => '/profile',
      ),
      GoRoute(
        path: '/dsp/emergency-fund/transparency',
        redirect: (context, state) => '/profile',
      ),
      GoRoute(
        path: '/dsp/remittances',
        redirect: (context, state) => '/profile',
      ),
      GoRoute(
        path: '/dsp/airline',
        redirect: (context, state) => '/dsp/travel/flights',
      ),
      GoRoute(
        path: '/dsp/dfdi',
        redirect: (context, state) => '/economy',
      ),
      GoRoute(
        path: '/dsp/crypto',
        redirect: (context, state) => '/profile',
      ),

      // Travel Portal
      GoRoute(
        path: '/dsp/travel/flights',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) => const FlightSearchScreen(),
      ),
      GoRoute(
        path: '/dsp/travel/hotels',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) => const HotelSearchScreen(),
      ),
      GoRoute(
        path: '/dsp/travel/stays',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) => const StaySearchScreen(),
      ),
      GoRoute(
        path: '/dsp/travel/car-rental',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) => const CarRentalSearchScreen(),
      ),
      GoRoute(
        path: '/dsp/travel/listing/:id',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final id = state.pathParameters['id']!;
          final extra = state.extra;
          if (extra is PeerListing) {
            return PeerListingDetailScreen(listing: extra);
          }
          return _PeerListingLoaderScreen(listingId: id);
        },
      ),

      // Real Estate
      GoRoute(
        path: '/dsp/real-estate',
        parentNavigatorKey: _rootNavigatorKey,
        redirect: (context, state) => '/dsp/real-estate/house',
      ),
      GoRoute(
        path: '/dsp/real-estate/listing/:id',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final id = state.pathParameters['id']!;
          final extra = state.extra;
          if (extra is RealEstateListing) {
            return RealEstateDetailScreen(listing: extra);
          }
          return _RealEstateListingLoaderScreen(listingId: id);
        },
      ),
      GoRoute(
        path: '/dsp/real-estate/:category',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final category = state.pathParameters['category'] ?? 'plot';
          return RealEstateSearchScreen(
            key: ValueKey('real_estate_$category'),
            category: category,
          );
        },
      ),
      GoRoute(
        path: '/dsp/real-estate-detail',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final extra = state.extra;
          if (extra is RealEstateListing) {
            return RealEstateDetailScreen(listing: extra);
          }
          final id = state.uri.queryParameters['id'] ?? '';
          return _RealEstateListingLoaderScreen(listingId: id);
        },
      ),
      GoRoute(
        path: '/dsp/real-estate-create',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final extras = state.extra as Map<String, dynamic>?;
          final category =
              state.uri.queryParameters['category'] ??
              extras?['category'] as String? ??
              'plot';
          return CreateRealEstateListingScreen(
            key: ValueKey('real_estate_create_$category'),
            defaultCategory: category,
            existing: extras?['listing'] as RealEstateListing?,
          );
        },
      ),

      // Economy Hub
      GoRoute(
        path: '/economy',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) => const EconomyHubScreen(),
      ),

      // Settings
      GoRoute(
        path: '/settings',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) => const SettingsScreen(),
      ),

      // ── Marketplace ──────────────────────────────────────────────
      GoRoute(
        path: '/marketplace',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final type = state.uri.queryParameters['type'];
          return MarketplaceScreen(
            key: ValueKey('marketplace_${type ?? 'product'}'),
            initialType: type,
          );
        },
      ),
      GoRoute(
        path: '/marketplace/create',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final extra = state.extra;
          if (extra is MarketplaceListing) {
            return CreateListingScreen(
              key: ValueKey('edit_listing_${extra.id}'),
              existingListing: extra,
            );
          }
          final type =
              state.uri.queryParameters['type'] ??
              (extra is String ? extra : null);
          return CreateListingScreen(
            key: ValueKey('create_listing_${type ?? 'product'}'),
            defaultListingType: type,
          );
        },
      ),
      GoRoute(
        path: '/marketplace/listing/:id',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) =>
            ListingDetailScreen(listingId: state.pathParameters['id']!),
      ),
      GoRoute(
        path: '/marketplace/my-listings',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final type = state.uri.queryParameters['type'];
          return MyListingsScreen(
            key: ValueKey('my_listings_${type ?? 'product'}'),
            listingType: type,
          );
        },
      ),
      GoRoute(
        path: '/marketplace/saved',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final type = state.uri.queryParameters['type'];
          return SavedListingsScreen(
            key: ValueKey('saved_listings_${type ?? 'product'}'),
            listingType: type,
          );
        },
      ),
      GoRoute(
        path: '/marketplace/parts/:make',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) => CompatiblePartsScreen(
          make: Uri.decodeComponent(state.pathParameters['make']!),
          model: state.uri.queryParameters['model'],
          year: state.uri.queryParameters['year'],
        ),
      ),
      GoRoute(
        path: '/marketplace/:id',
        parentNavigatorKey: _rootNavigatorKey,
        redirect: (context, state) =>
            '/marketplace/listing/${state.pathParameters['id']}',
      ),

      // Current User Profile (Self)
      GoRoute(
        path: '/profile',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final userId =
              ref.read(authRepositoryProvider).currentUser?.uid ?? '';
          final enforce =
              state.uri.queryParameters['enforceLocation'] == 'true';
          return UserProfileScreen(userId: userId, isEnforced: enforce);
        },
      ),

      // User Profile Route (Other or Self by ID)
      GoRoute(
        path: '/profile/:userId',
        parentNavigatorKey: _rootNavigatorKey,
        builder: (context, state) {
          final userId = state.pathParameters['userId']!;
          final extra = state.extra as Map<String, dynamic>?;
          final double? distance = extra?['distance'] as double?;
          return UserProfileScreen(userId: userId, initialDistance: distance);
        },
      ),

      // Admin Dashboard Routes
      ShellRoute(
        builder: (context, state, child) {
          return AdminDashboardScreen(child: child);
        },
        routes: [
          GoRoute(path: '/admin', redirect: (_, _) => '/admin/overview'),
          GoRoute(
            path: '/admin/overview',
            pageBuilder: (context, state) =>
                const NoTransitionPage(child: AdminOverviewScreen()),
          ),
          GoRoute(
            path: '/admin/users',
            pageBuilder: (context, state) =>
                const NoTransitionPage(child: AdminUsersScreen()),
          ),
          GoRoute(
            path: '/admin/communities',
            pageBuilder: (context, state) =>
                const NoTransitionPage(child: AdminCommunitiesScreen()),
          ),
          GoRoute(
            path: '/admin/chamber-requests',
            pageBuilder: (context, state) =>
                const NoTransitionPage(child: AdminChamberRequestsScreen()),
          ),
        ],
      ),

      // Root Route
      GoRoute(
        path: '/',
        builder: (context, state) {
          final isAuthenticated = ref.watch(authStateProvider).value != null;
          if (isAuthenticated) {
            WidgetsBinding.instance.addPostFrameCallback((_) {
              context.go('/chats');
            });
          }
          return const SplashScreen();
        },
      ),
    ],
  );
});

class _PeerListingLoaderScreen extends ConsumerStatefulWidget {
  final String listingId;
  const _PeerListingLoaderScreen({required this.listingId});

  @override
  ConsumerState<_PeerListingLoaderScreen> createState() =>
      _PeerListingLoaderScreenState();
}

class _PeerListingLoaderScreenState
    extends ConsumerState<_PeerListingLoaderScreen> {
  PeerListing? _listing;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    final cached = ref
        .read(peerListingRepositoryProvider)
        .getCachedListing(widget.listingId);
    if (cached != null) {
      _listing = cached;
      _loading = false;
    }
    _fetch();
  }

  Future<void> _fetch() async {
    final res = await ref
        .read(peerListingRepositoryProvider)
        .getListing(widget.listingId);
    if (mounted) {
      setState(() {
        _listing = res ?? _listing;
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_listing != null) {
      return PeerListingDetailScreen(listing: _listing!);
    }
    if (_loading) {
      return Scaffold(
        appBar: AppBar(),
        body: const Center(child: CircularProgressIndicator()),
      );
    }
    return Scaffold(
      appBar: AppBar(),
      body: const Center(child: Text('Listing not found')),
    );
  }
}

class _RealEstateListingLoaderScreen extends ConsumerStatefulWidget {
  final String listingId;
  const _RealEstateListingLoaderScreen({required this.listingId});

  @override
  ConsumerState<_RealEstateListingLoaderScreen> createState() =>
      _RealEstateListingLoaderScreenState();
}

class _RealEstateListingLoaderScreenState
    extends ConsumerState<_RealEstateListingLoaderScreen> {
  RealEstateListing? _listing;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    if (widget.listingId.isEmpty) {
      _loading = false;
      return;
    }
    final cached = ref
        .read(realEstateRepositoryProvider)
        .getCachedListing(widget.listingId);
    if (cached != null) {
      _listing = cached;
      _loading = false;
    }
    _fetch();
  }

  Future<void> _fetch() async {
    if (widget.listingId.isEmpty) return;
    final res = await ref
        .read(realEstateRepositoryProvider)
        .getListing(widget.listingId);
    if (mounted) {
      setState(() {
        _listing = res ?? _listing;
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_listing != null) {
      return RealEstateDetailScreen(listing: _listing!);
    }
    if (_loading) {
      return Scaffold(
        appBar: AppBar(),
        body: const Center(child: CircularProgressIndicator()),
      );
    }
    return Scaffold(
      appBar: AppBar(),
      body: const Center(child: Text('Property not found')),
    );
  }
}

class _CommunityMembersLoaderScreen extends ConsumerWidget {
  final String communityId;
  const _CommunityMembersLoaderScreen({required this.communityId});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final asyncCommunity = ref.watch(communityProvider(communityId));
    return asyncCommunity.when(
      data: (community) {
        if (community == null) {
          return Scaffold(
            appBar: AppBar(),
            body: const Center(child: Text('Community not found')),
          );
        }
        return CommunityMembersScreen(
          communityId: communityId,
          community: community,
        );
      },
      loading: () => Scaffold(
        appBar: AppBar(),
        body: const Center(child: CircularProgressIndicator()),
      ),
      error: (_, _) => Scaffold(
        appBar: AppBar(),
        body: const Center(child: Text('Error loading community')),
      ),
    );
  }
}
