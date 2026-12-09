import 'dart:async';
import 'dart:ui';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons/lucide_icons.dart';
import 'package:cached_network_image/cached_network_image.dart';
import 'package:diaspora_nearby/theme/app_theme.dart';
import 'package:diaspora_nearby/features/auth/repository/auth_repository.dart';
import 'package:diaspora_nearby/features/marketplace/models/marketplace_listing.dart';
import 'package:diaspora_nearby/features/marketplace/repository/marketplace_repository.dart';
import 'package:diaspora_nearby/features/marketplace/screens/marketplace_screen.dart'
    show categoryIcon;
import 'package:diaspora_nearby/features/shared/widgets/currency_price_display.dart';
import 'package:diaspora_nearby/features/marketplace/widgets/marketplace_card_helpers.dart';
import 'package:timeago/timeago.dart' as timeago;
import 'package:url_launcher/url_launcher.dart';
import 'package:diaspora_nearby/features/profile/repository/profile_repository.dart';
import 'package:diaspora_nearby/features/chat/models/chat.dart';
import 'package:diaspora_nearby/features/chat/repository/chat_repository.dart';

class ListingDetailScreen extends ConsumerStatefulWidget {
  final String listingId;

  const ListingDetailScreen({super.key, required this.listingId});

  @override
  ConsumerState<ListingDetailScreen> createState() =>
      _ListingDetailScreenState();
}

class _ListingDetailScreenState extends ConsumerState<ListingDetailScreen> {
  MarketplaceListing? _listing;
  Chat? _listingChat;
  Future<Chat?>? _listingChatFuture;
  bool _isOpeningChat = false;
  bool _isLoading = true;
  bool _isSaved = false;
  int _currentImageIndex = 0;
  final PageController _imagePageController = PageController();
  String? _viewerCountryCode;

  @override
  void initState() {
    super.initState();
    final repo = ref.read(marketplaceRepositoryProvider);
    final cached = repo.getCachedListing(widget.listingId);
    if (cached != null) {
      _listing = cached;
      _isLoading = false;
      _isSaved = repo.isListingSavedSync(widget.listingId);
      _listingChat = ref
          .read(chatRepositoryProvider)
          .getCachedListingChat(cached.id);
    }
    _viewerCountryCode = ref.read(userProfileProvider).value?.hostCountryCode;
    _loadListing();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final profile = ref.read(userProfileProvider).value;
      if (profile != null && _viewerCountryCode != profile.hostCountryCode) {
        setState(() => _viewerCountryCode = profile.hostCountryCode);
      }
      if (_listing != null) {
        _listingChatFuture ??= _ensureListingChat(_listing!);
      }
    });
  }

  @override
  void dispose() {
    _imagePageController.dispose();
    super.dispose();
  }

  Future<void> _loadListing() async {
    try {
      final repo = ref.read(marketplaceRepositoryProvider);
      final user = ref.read(authRepositoryProvider).currentUser;

      final listingFuture = repo.getListingById(widget.listingId);
      final savedFuture = user != null
          ? repo.isListingSaved(widget.listingId, user.uid)
          : Future.value(false);

      final listing = await listingFuture;
      if (listing != null) {
        unawaited(repo.incrementViewCount(widget.listingId));

        if (user != null) {
          _listingChat ??= ref
              .read(chatRepositoryProvider)
              .getCachedListingChat(listing.id);
          _listingChatFuture ??= _ensureListingChat(listing);
        }
      }
      final saved = await savedFuture;
      if (mounted) {
        setState(() {
          if (listing != null) _listing = listing;
          _isSaved = saved;
          _isLoading = false;
        });
      }
    } catch (e) {
      debugPrint('❌ Error loading listing ${widget.listingId}: $e');
      if (mounted) {
        setState(() {
          _isLoading = false;
        });
      }
    }
  }

  String _categoryLabel(MarketplaceListing listing) {
    switch (listing.listingType) {
      case ListingType.service:
        return 'Service';
      case ListingType.job:
        return 'Job';
      default:
        return 'Product';
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final isDark = theme.brightness == Brightness.dark;

    if (_isLoading) {
      return Scaffold(
        appBar: AppBar(elevation: 0, backgroundColor: Colors.transparent),
        body: const Center(
          child: CircularProgressIndicator(color: AppTheme.accent),
        ),
      );
    }

    if (_listing == null) {
      return Scaffold(
        appBar: AppBar(elevation: 0, backgroundColor: Colors.transparent),
        body: Center(
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(LucideIcons.fileX, size: 48, color: theme.hintColor),
              const SizedBox(height: 16),
              Text(
                'Listing not found',
                style: TextStyle(fontSize: 16, color: theme.hintColor),
              ),
            ],
          ),
        ),
      );
    }

    final listing = _listing!;
    final userId = ref.read(authRepositoryProvider).currentUser?.uid;
    final isOwner = listing.sellerId == userId;

    return Scaffold(
      backgroundColor: theme.scaffoldBackgroundColor,
      body: CustomScrollView(
        slivers: [
          // ── Slim pinned AppBar ────────────────────────────────────
          SliverAppBar(
            pinned: true,
            elevation: 0,
            backgroundColor: theme.scaffoldBackgroundColor,
            actions: [
              IconButton(
                icon: Icon(
                  _isSaved ? Icons.bookmark : Icons.bookmark_border,
                  color: _isSaved ? AppTheme.accent : null,
                ),
                onPressed: () => _toggleSave(listing),
              ),
              if (isOwner)
                PopupMenuButton<String>(
                  onSelected: (v) => _onMenuAction(v, listing),
                  icon: const Icon(LucideIcons.moreVertical, size: 20),
                  itemBuilder: (_) {
                    final catLabel = _categoryLabel(listing);
                    return [
                      PopupMenuItem(
                        value: 'edit',
                        child: Text('Edit $catLabel'),
                      ),
                      if (listing.status == ListingStatus.active)
                        PopupMenuItem(
                          value: 'pause',
                          child: Text('Pause $catLabel'),
                        ),
                      if (listing.status == ListingStatus.paused ||
                          listing.status == ListingStatus.sold)
                        PopupMenuItem(
                          value: 'activate',
                          child: Text('Activate $catLabel'),
                        ),
                      if (listing.status != ListingStatus.sold)
                        PopupMenuItem(
                          value: 'sold',
                          child: Text(
                            listing.listingType == ListingType.job
                                ? 'Mark as Filled'
                                : listing.listingType == ListingType.service
                                ? 'Mark as Booked'
                                : 'Mark as Sold',
                          ),
                        ),
                      PopupMenuItem(
                        value: 'delete',
                        child: Text(
                          'Delete $catLabel',
                          style: const TextStyle(color: AppTheme.error),
                        ),
                      ),
                    ];
                  },
                )
              else
                IconButton(
                  icon: const Icon(LucideIcons.flag, size: 18),
                  onPressed: () => _reportListing(listing),
                ),
            ],
          ),

          // ── Image Section ──────────────────────────────────────────
          if (listing.images.isNotEmpty)
            SliverToBoxAdapter(
              child: Column(
                children: [
                  // Main image — tappable for fullscreen
                  SizedBox(
                    height: 300,
                    width: double.infinity,
                    child: PageView.builder(
                      controller: _imagePageController,
                      itemCount: listing.images.length,
                      onPageChanged: (i) =>
                          setState(() => _currentImageIndex = i),
                      itemBuilder: (_, i) => GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () => _openFullScreenViewer(listing.images, i),
                        child: CachedNetworkImage(
                          imageUrl: listing.images[i],
                          fit: BoxFit.cover,
                          width: double.infinity,
                        ),
                      ),
                    ),
                  ),

                  // Thumbnail strip
                  if (listing.images.length > 1)
                    Container(
                      height: 64,
                      margin: const EdgeInsets.only(top: 8),
                      child: ListView.separated(
                        scrollDirection: Axis.horizontal,
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                        itemCount: listing.images.length,
                        separatorBuilder: (_, _) => const SizedBox(width: 6),
                        itemBuilder: (_, i) => GestureDetector(
                          onTap: () {
                            _imagePageController.animateToPage(
                              i,
                              duration: const Duration(milliseconds: 250),
                              curve: Curves.easeInOut,
                            );
                          },
                          child: AnimatedContainer(
                            duration: const Duration(milliseconds: 200),
                            width: 64,
                            decoration: BoxDecoration(
                              color: _currentImageIndex == i
                                  ? AppTheme.accent.withValues(alpha: 0.25)
                                  : const Color(0x14888888),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: ClipRRect(
                              borderRadius: BorderRadius.circular(6),
                              child: CachedNetworkImage(
                                imageUrl: listing.images[i],
                                fit: BoxFit.cover,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            )
          else
            SliverToBoxAdapter(
              child: Container(
                height: 200,
                color: isDark
                    ? Colors.white.withValues(alpha: 0.05)
                    : Colors.black.withValues(alpha: 0.04),
                child: Center(
                  child: Icon(
                    categoryIcon(listing.category),
                    size: 64,
                    color: theme.hintColor.withValues(alpha: 0.2),
                  ),
                ),
              ),
            ),

          // ── Content ───────────────────────────────────────────────
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(8, 16, 8, 16),
            sliver: SliverList(
              delegate: SliverChildListDelegate([
                // Status badge (if not active)
                if (listing.status != ListingStatus.active)
                  _buildStatusBadge(listing, theme),
                // Seller's local currency price (or Job salary range / Negotiable when priceAmount is 0)
                if (listing.priceAmount > 0 ||
                    (listing.listingType == ListingType.product &&
                        !listing.priceNegotiable) ||
                    _hasValue(listing.jobDetails?['salaryRange']) ||
                    listing.priceNegotiable)
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      Flexible(
                        child: listing.priceAmount > 0
                            ? CurrencyPriceDisplay(
                                amount: listing.priceAmount,
                                sellerCountryCode: listing.sellerCountryCode,
                                viewerCountryCode: _viewerCountryCode,
                                showToggle: false,
                                primaryColor: marketplaceSageGreen,
                                primaryStyle: const TextStyle(
                                  fontSize: 24,
                                  fontWeight: FontWeight.bold,
                                  color: marketplaceSageGreen,
                                ),
                              )
                            : Text(
                                _hasValue(listing.jobDetails?['salaryRange'])
                                    ? listing.jobDetails!['salaryRange']
                                          .toString()
                                          .trim()
                                    : listing.listingType == ListingType.job
                                    ? 'Salary Negotiable'
                                    : listing.listingType == ListingType.service
                                    ? 'Rate Negotiable'
                                    : 'Negotiable',
                                style: const TextStyle(
                                  fontSize: 22,
                                  fontWeight: FontWeight.bold,
                                  color: marketplaceSageGreen,
                                ),
                              ),
                      ),
                      if (listing.priceNegotiable &&
                          (listing.priceAmount > 0 ||
                              _hasValue(
                                listing.jobDetails?['salaryRange'],
                              ))) ...[
                        const SizedBox(width: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 3,
                          ),
                          decoration: BoxDecoration(
                            color: marketplaceSageGreen.withValues(alpha: 0.12),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: const Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                LucideIcons.tag,
                                size: 10,
                                color: marketplaceSageGreen,
                              ),
                              SizedBox(width: 4),
                              Text(
                                'Negotiable',
                                style: TextStyle(
                                  fontSize: 10,
                                  fontWeight: FontWeight.w500,
                                  color: marketplaceSageGreen,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                      const Spacer(),
                      // "Find Parts" button for vehicles & motorcycles
                      if (((listing.category == MarketplaceCategory.vehicles &&
                              _hasValue(listing.vehicleDetails?['make'])) ||
                          (listing.category ==
                                  MarketplaceCategory.motorcycles &&
                              _hasValue(
                                listing.motorcycleDetails?['make'],
                              )))) ...[
                        GestureDetector(
                          onTap: () {
                            final make =
                                listing.category ==
                                    MarketplaceCategory.motorcycles
                                ? (listing.motorcycleDetails?['make'] ??
                                          listing.vehicleDetails?['make'] ??
                                          '')
                                      .toString()
                                : listing.vehicleDetails!['make'].toString();
                            final model =
                                listing.category ==
                                    MarketplaceCategory.motorcycles
                                ? (listing.motorcycleDetails?['model'] ??
                                          listing.vehicleDetails?['model'] ??
                                          '')
                                      .toString()
                                : (listing.vehicleDetails?['model'] ?? '')
                                      .toString();
                            final year =
                                listing.category ==
                                    MarketplaceCategory.motorcycles
                                ? (listing.motorcycleDetails?['year'] ??
                                          listing.vehicleDetails?['year'] ??
                                          '')
                                      .toString()
                                : (listing.vehicleDetails?['year'] ?? '')
                                      .toString();

                            final encodedMake = Uri.encodeComponent(make);
                            var path = '/marketplace/parts/$encodedMake';
                            final queryParams = <String, String>{};
                            if (model.isNotEmpty) queryParams['model'] = model;
                            if (year.isNotEmpty) queryParams['year'] = year;
                            if (queryParams.isNotEmpty) {
                              path +=
                                  '?${queryParams.entries.map((e) => '${e.key}=${Uri.encodeComponent(e.value)}').join('&')}';
                            }
                            context.push(path);
                          },
                          child: Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 10,
                              vertical: 6,
                            ),
                            decoration: BoxDecoration(
                              color: Colors.orange.withValues(alpha: 0.12),
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: const Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(
                                  LucideIcons.wrench,
                                  size: 12,
                                  color: Colors.orange,
                                ),
                                SizedBox(width: 5),
                                Text(
                                  'Find Parts',
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                    color: Colors.orange,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),

                const SizedBox(height: 12),

                // Title
                Text(
                  listing.title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.bold,
                    color: theme.colorScheme.onSurface,
                  ),
                ),

                const SizedBox(height: 8),

                // Badges row
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: [
                    _buildIconChip(
                      categoryIcon(listing.category),
                      MarketplaceCategory.displayName(listing.category),
                      isDark,
                    ),
                    if (_hasValue(listing.subcategory))
                      _buildIconChip(null, listing.subcategory!.trim(), isDark),
                    _buildIconChip(
                      listing.scope == ListingScope.international
                          ? LucideIcons.globe
                          : LucideIcons.mapPin,
                      listing.scope == ListingScope.international
                          ? 'International'
                          : 'Local',
                      isDark,
                    ),
                    if (listing.condition != null &&
                        listing.listingType == ListingType.product &&
                        listing.category != MarketplaceCategory.realEstate)
                      _buildIconChip(
                        null,
                        ItemCondition.displayName(listing.condition!),
                        isDark,
                        color: conditionColor(listing.condition!),
                      ),
                    _buildIconChip(
                      listing.listingType == ListingType.product
                          ? LucideIcons.package
                          : listing.listingType == ListingType.job
                          ? LucideIcons.briefcase
                          : LucideIcons.wrench,
                      listing.listingType == ListingType.product
                          ? 'Product'
                          : listing.listingType == ListingType.job
                          ? 'Job'
                          : 'Service',
                      isDark,
                    ),
                  ],
                ),

                const SizedBox(height: 20),

                // Description
                _buildSection('Description', theme),
                const SizedBox(height: 6),
                Text(
                  listing.description,
                  style: TextStyle(
                    fontSize: 14,
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.75),
                    height: 1.5,
                  ),
                ),

                const SizedBox(height: 20),

                // ── Category-specific details ───────────────────────
                _buildContextualDetails(listing, theme, isDark),

                // ── Seller / Poster Info ─────────────────────────────
                const SizedBox(height: 20),
                _buildSellerCard(listing, theme, isDark),

                // Delivery (Physical Products only — never on Jobs, Services, or Real Estate)
                if (listing.listingType == ListingType.product &&
                    listing.category != MarketplaceCategory.realEstate &&
                    listing.deliveryOptions != null &&
                    listing.deliveryOptions!.isNotEmpty) ...[
                  const SizedBox(height: 20),
                  _buildSection('Delivery', theme),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: listing.deliveryOptions!
                        .where((d) => d.trim().isNotEmpty)
                        .map(
                          (d) => _buildIconChip(
                            _deliveryIcon(d.trim().toLowerCase()),
                            DeliveryOption.displayName(d),
                            isDark,
                          ),
                        )
                        .toList(),
                  ),
                ],

                // Stats
                const SizedBox(height: 20),
                Row(
                  children: [
                    _buildStat(LucideIcons.eye, '${listing.viewCount}', theme),
                    const SizedBox(width: 16),
                    _buildStat(
                      LucideIcons.bookmark,
                      '${listing.savedCount}',
                      theme,
                    ),
                    const Spacer(),
                    if (listing.createdAt != null)
                      Text(
                        '${listing.listingType == ListingType.job ? 'Posted' : 'Listed'} ${timeago.format(listing.createdAt!)}',
                        style: TextStyle(fontSize: 11, color: theme.hintColor),
                      ),
                  ],
                ),

                const SizedBox(height: 80), // space for bottom bar
              ]),
            ),
          ),
        ],
      ),

      // ── Bottom Action Bar ────────────────────────────────────────
      bottomNavigationBar: isOwner
          ? _buildOwnerBottomBar(listing, theme, isDark)
          : _buildBottomBar(listing, theme, isDark),
    );
  }

  // ─── Owner Bottom Action Bar ────────────────────────────────────────
  Widget _buildOwnerBottomBar(
    MarketplaceListing listing,
    ThemeData theme,
    bool isDark,
  ) {
    const sageGreen = marketplaceSageGreen;
    final isJob = listing.listingType == ListingType.job;
    final isService = listing.listingType == ListingType.service;
    final isSold = listing.status == ListingStatus.sold;
    final isPaused = listing.status == ListingStatus.paused;

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      decoration: BoxDecoration(
        color: isDark
            ? Colors.white.withValues(alpha: 0.02)
            : Colors.black.withValues(alpha: 0.01),
      ),
      child: SafeArea(
        child: Row(
          children: [
            // Primary action: Open Listing Chat (Job Chat / Service Chat / Shop Chat)
            Expanded(
              child: ElevatedButton.icon(
                onPressed: _isOpeningChat
                    ? null
                    : () {
                        final sellerRole = _getSellerRole(listing);
                        final listingType = _getListingType(listing);
                        _navigateToListingChat(
                          listing,
                          sellerRole,
                          listingType,
                        );
                      },
                icon: _isOpeningChat
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : Icon(
                        isJob
                            ? LucideIcons.briefcase
                            : isService
                            ? LucideIcons.wrench
                            : LucideIcons.shoppingCart,
                        size: 18,
                      ),
                label: Text(
                  isJob
                      ? 'Open Job Chat'
                      : isService
                      ? 'Open Service Chat'
                      : 'Open Shop Chat',
                  style: const TextStyle(
                    fontWeight: FontWeight.bold,
                    fontSize: 15,
                  ),
                ),
                style: ElevatedButton.styleFrom(
                  backgroundColor: sageGreen,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            // Secondary: Mark Sold / Filled / Booked or Relist / Reopen
            ElevatedButton.icon(
              onPressed: () => _onMenuAction(
                (isSold || isPaused) ? 'activate' : 'sold',
                listing,
              ),
              icon: Icon(
                (isSold || isPaused)
                    ? LucideIcons.rotateCcw
                    : LucideIcons.checkCircle2,
                size: 16,
              ),
              label: Text(
                (isSold || isPaused)
                    ? (isJob || isService ? 'Reopen' : 'Relist')
                    : (isJob
                          ? 'Mark Filled'
                          : isService
                          ? 'Mark Booked'
                          : 'Mark Sold'),
                style: const TextStyle(
                  fontWeight: FontWeight.w600,
                  fontSize: 13,
                ),
              ),
              style: ElevatedButton.styleFrom(
                backgroundColor: theme.colorScheme.surfaceContainerHighest,
                foregroundColor: (isSold || isPaused)
                    ? AppTheme.accent
                    : sageGreen,
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 14,
                ),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
            ),
            const SizedBox(width: 8),
            // Edit button
            SizedBox(
              width: 48,
              child: ElevatedButton(
                onPressed: () => _onMenuAction('edit', listing),
                style: ElevatedButton.styleFrom(
                  backgroundColor: theme.colorScheme.surfaceContainerHighest,
                  foregroundColor: theme.colorScheme.onSurface,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
                child: const Icon(LucideIcons.edit3, size: 18),
              ),
            ),
          ],
        ),
      ),
    );
  }

  // ─── Bottom Action Bar ──────────────────────────────────────────────
  Widget _buildBottomBar(
    MarketplaceListing listing,
    ThemeData theme,
    bool isDark,
  ) {
    const sageGreen = marketplaceSageGreen;
    final isJob = listing.listingType == ListingType.job;
    final isService = listing.listingType == ListingType.service;
    final applicationUrl = listing.jobDetails?['applicationUrl'] as String?;

    // Determine primary button text + icon + action
    String primaryLabel;
    IconData primaryIcon;
    VoidCallback primaryAction;

    if (isJob) {
      primaryLabel = 'Apply';
      primaryIcon = LucideIcons.fileUp;
      primaryAction = () => _applyWithResume(listing);
    } else if (isService) {
      primaryLabel = 'Inquire';
      primaryIcon = LucideIcons.messageCircle;
      primaryAction = () => _openListingChat(listing);
    } else {
      primaryLabel = 'Message Seller';
      primaryIcon = LucideIcons.messageCircle;
      primaryAction = () => _openListingChat(listing);
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      decoration: BoxDecoration(
        color: isDark
            ? Colors.white.withValues(alpha: 0.02)
            : Colors.black.withValues(alpha: 0.01),
      ),
      child: SafeArea(
        child: Row(
          children: [
            // Primary action button (Buy / Apply / Hire)
            Expanded(
              child: ElevatedButton.icon(
                onPressed: primaryAction,
                icon: Icon(primaryIcon, size: 18),
                label: Text(
                  primaryLabel,
                  style: const TextStyle(
                    fontWeight: FontWeight.bold,
                    fontSize: 15,
                  ),
                ),
                style: ElevatedButton.styleFrom(
                  backgroundColor: sageGreen,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            // Secondary: Open listing chat
            SizedBox(
              width: 56,
              child: ElevatedButton(
                onPressed: _isOpeningChat
                    ? null
                    : () => _openListingChat(listing),
                style: ElevatedButton.styleFrom(
                  backgroundColor: theme.colorScheme.surfaceContainerHighest,
                  foregroundColor: sageGreen,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
                child: _isOpeningChat
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: sageGreen,
                        ),
                      )
                    : const Icon(LucideIcons.messageCircle, size: 20),
              ),
            ),
            // External link for jobs with applicationUrl
            if (isJob &&
                applicationUrl != null &&
                applicationUrl.isNotEmpty) ...[
              const SizedBox(width: 8),
              SizedBox(
                width: 50,
                child: ElevatedButton(
                  onPressed: () => _openApplicationLink(applicationUrl),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: theme.colorScheme.surfaceContainerHighest,
                    foregroundColor: theme.colorScheme.primary,
                    padding: const EdgeInsets.symmetric(vertical: 14),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                  child: const Icon(LucideIcons.externalLink, size: 20),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  /// Pick a document (CV/Resume) and navigate to the listing chat to send it
  Future<void> _applyWithResume(MarketplaceListing listing) async {
    if (!mounted) return;

    await _openListingChat(listing);

    if (mounted) {
      // Brief guidance toast
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Row(
            children: [
              Icon(LucideIcons.paperclip, size: 16, color: Colors.white),
              SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Use the attachment button to send your CV/Resume',
                  style: TextStyle(fontWeight: FontWeight.w500),
                ),
              ),
            ],
          ),
          backgroundColor: AppTheme.accent,
          behavior: SnackBarBehavior.floating,
          duration: Duration(seconds: 4),
        ),
      );
    }
  }

  /// Open an external application link in the browser
  Future<void> _openApplicationLink(String url) async {
    final uri = Uri.parse(url);
    try {
      if (await canLaunchUrl(uri)) {
        await launchUrl(uri, mode: LaunchMode.externalApplication);
      } else {
        throw 'Could not open link';
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not open application link: $e')),
        );
      }
    }
  }

  bool _hasValue(dynamic v) => v != null && v.toString().trim().isNotEmpty;

  String _formatDeadline(String raw) {
    final trimmed = raw.trim();
    final dt = DateTime.tryParse(trimmed);
    if (dt == null) return trimmed;
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    return '${months[dt.month - 1]} ${dt.day}, ${dt.year}';
  }

  String _formatServiceExperience(String raw) {
    final trimmed = raw.trim();
    final lower = trimmed.toLowerCase();
    if (lower.contains('yr') || lower.contains('year')) {
      return trimmed;
    }
    return '$trimmed yrs';
  }

  String _formatRealEstatePurpose(String raw) {
    final lower = raw.trim().toLowerCase();
    if (lower == 'rent' || lower == 'for rent') return 'For Rent';
    if (lower == 'sale' || lower == 'for sale') return 'For Sale';
    return raw.trim();
  }

  String _formatVisaSponsorship(dynamic raw) {
    if (raw is bool) return raw ? 'Yes' : 'No';
    final str = raw.toString().trim();
    if (str.toLowerCase() == 'true') return 'Yes';
    if (str.toLowerCase() == 'false') return 'No';
    return str;
  }

  // ─── Contextual Category Details ──────────────────────────────────────
  Widget _buildContextualDetails(
    MarketplaceListing listing,
    ThemeData theme,
    bool isDark,
  ) {
    final widgets = <Widget>[];

    // Car
    if (listing.vehicleDetails != null &&
        listing.category == MarketplaceCategory.vehicles) {
      final v = listing.vehicleDetails!;

      // Primary specs — always visible
      final primarySpecs = <Widget>[
        if (_hasValue(v['make']))
          _detailItem('Make', v['make'].toString().trim(), isDark),
        if (_hasValue(v['model']))
          _detailItem('Model', v['model'].toString().trim(), isDark),
        if (_hasValue(v['year']))
          _detailItem('Year', v['year'].toString().trim(), isDark),
        if (_hasValue(v['mileage']))
          _detailItem('Mileage', '${v['mileage'].toString().trim()} km', isDark),
        if (_hasValue(v['transmission']))
          _detailItem('Trans.', v['transmission'].toString().trim(), isDark),
        if (_hasValue(v['fuelType']))
          _detailItem('Fuel', v['fuelType'].toString().trim(), isDark),
      ];

      // Secondary specs — body, drive, engine
      final secondarySpecs = <Widget>[
        if (_hasValue(v['bodyType']))
          _detailItem('Body', v['bodyType'].toString().trim(), isDark),
        if (_hasValue(v['driveType']))
          _detailItem('Drive', v['driveType'].toString().trim(), isDark),
        if (_hasValue(v['engineSize']))
          _detailItem('Engine', v['engineSize'].toString().trim(), isDark),
        if (_hasValue(v['horsepower']))
          _detailItem('Power', '${v['horsepower'].toString().trim()} hp', isDark),
        if (_hasValue(v['doors']))
          _detailItem('Doors', v['doors'].toString().trim(), isDark),
        if (_hasValue(v['trim']))
          _detailItem('Trim', v['trim'].toString().trim(), isDark),
        if (_hasValue(v['series']))
          _detailItem('Series', v['series'].toString().trim(), isDark),
        if (_hasValue(v['vehicleType']))
          _detailItem('Type', v['vehicleType'].toString().trim(), isDark),
      ];

      // Safety & EV specs
      final safetySpecs = <Widget>[
        if (_hasValue(v['abs']))
          _detailItem('ABS', v['abs'].toString().trim(), isDark),
        if (_hasValue(v['airbagLocations']))
          _detailItem('Airbags', v['airbagLocations'].toString().trim(), isDark),
        if (_hasValue(v['gvwr']))
          _detailItem('GVWR', v['gvwr'].toString().trim(), isDark),
        if (_hasValue(v['electrificationType']))
          _detailItem(
            'Electrification',
            v['electrificationType'].toString().trim(),
            isDark,
          ),
        if (_hasValue(v['batteryKWh']))
          _detailItem(
            'Battery',
            '${v['batteryKWh'].toString().trim()} kWh',
            isDark,
          ),
      ];

      final hasPlantOrigin =
          _hasValue(v['plantCountry']) || _hasValue(v['plantCity']);
      final hasVin = _hasValue(v['vin']);

      if (primarySpecs.isNotEmpty ||
          secondarySpecs.isNotEmpty ||
          safetySpecs.isNotEmpty ||
          hasPlantOrigin ||
          hasVin) {
        widgets.addAll([
          _buildSection('Car Details', theme),
          const SizedBox(height: 8),
          if (primarySpecs.isNotEmpty) _buildDetailGrid(primarySpecs),
          if (secondarySpecs.isNotEmpty) ...[
            if (primarySpecs.isNotEmpty) const SizedBox(height: 10),
            _buildDetailGrid(secondarySpecs),
          ],
          if (safetySpecs.isNotEmpty) ...[
            if (primarySpecs.isNotEmpty || secondarySpecs.isNotEmpty)
              const SizedBox(height: 10),
            _buildDetailGrid(safetySpecs),
          ],
          // Plant origin badge
          if (hasPlantOrigin) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              decoration: BoxDecoration(
                color: isDark
                    ? Colors.white.withValues(alpha: 0.04)
                    : Colors.black.withValues(alpha: 0.02),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(LucideIcons.factory, size: 13, color: theme.hintColor),
                  const SizedBox(width: 6),
                  Text(
                    'Made in ${[if (_hasValue(v['plantCity'])) v['plantCity'].toString().trim(), if (_hasValue(v['plantCountry'])) v['plantCountry'].toString().trim()].join(', ')}',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                      color: theme.hintColor,
                      fontStyle: FontStyle.italic,
                    ),
                  ),
                ],
              ),
            ),
          ],
          // VIN display
          if (hasVin) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              decoration: BoxDecoration(
                color: isDark
                    ? Colors.white.withValues(alpha: 0.04)
                    : Colors.black.withValues(alpha: 0.02),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    LucideIcons.fingerprint,
                    size: 13,
                    color: theme.hintColor,
                  ),
                  const SizedBox(width: 6),
                  Text(
                    'VIN: ${v['vin'].toString().trim()}',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w500,
                      color: theme.hintColor,
                      letterSpacing: 1.1,
                      fontFamily: 'monospace',
                    ),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 16),
        ]);
      }
    }

    // Motorcycle
    if (listing.motorcycleDetails != null &&
        listing.category == MarketplaceCategory.motorcycles) {
      final m = listing.motorcycleDetails!;
      final motoSpecs = <Widget>[
        if (_hasValue(m['make']))
          _detailItem('Make', m['make'].toString().trim(), isDark),
        if (_hasValue(m['model']))
          _detailItem('Model', m['model'].toString().trim(), isDark),
        if (_hasValue(m['year']))
          _detailItem('Year', m['year'].toString().trim(), isDark),
        if (_hasValue(m['mileage']))
          _detailItem('Mileage', '${m['mileage'].toString().trim()} km', isDark),
        if (_hasValue(m['engineSize']))
          _detailItem('Engine', m['engineSize'].toString().trim(), isDark),
        if (_hasValue(m['type']))
          _detailItem('Type', m['type'].toString().trim(), isDark),
      ];
      if (motoSpecs.isNotEmpty) {
        widgets.addAll([
          _buildSection('Motorcycle Details', theme),
          const SizedBox(height: 8),
          _buildDetailGrid(motoSpecs),
          const SizedBox(height: 16),
        ]);
      }
    }

    // Car Parts
    if (listing.carPartsDetails != null &&
        listing.category == MarketplaceCategory.carParts) {
      final cp = listing.carPartsDetails!;
      final partSpecs = <Widget>[
        if (_hasValue(cp['partNumber']))
          _detailItem('Part #', cp['partNumber'].toString().trim(), isDark),
        if (_hasValue(cp['carMake']))
          _detailItem('Fits Make', cp['carMake'].toString().trim(), isDark),
        if (_hasValue(cp['carModel']))
          _detailItem('Fits Model', cp['carModel'].toString().trim(), isDark),
        if (_hasValue(cp['carYear']))
          _detailItem('Fits Year', cp['carYear'].toString().trim(), isDark),
        if (_hasValue(cp['vin']))
          _detailItem('VIN', cp['vin'].toString().trim(), isDark),
        if (_hasValue(cp['oem']))
          _detailItem('OEM', cp['oem'].toString().trim(), isDark),
      ];
      final compatibleModels = (cp['compatibleModels'] is List)
          ? (cp['compatibleModels'] as List)
                .map((m) => m.toString().trim())
                .where((m) => m.isNotEmpty)
                .toList()
          : const <String>[];

      if (partSpecs.isNotEmpty || compatibleModels.isNotEmpty) {
        widgets.addAll([
          _buildSection('Part Details', theme),
          const SizedBox(height: 8),
          if (partSpecs.isNotEmpty) _buildDetailGrid(partSpecs),
          // Compatible models list
          if (compatibleModels.isNotEmpty) ...[
            if (partSpecs.isNotEmpty) const SizedBox(height: 10),
            Text(
              'Also fits',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: theme.hintColor,
              ),
            ),
            const SizedBox(height: 4),
            Wrap(
              spacing: 6,
              runSpacing: 4,
              children: compatibleModels
                  .map(
                    (m) => Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 3,
                      ),
                      decoration: BoxDecoration(
                        color: isDark
                            ? Colors.white.withValues(alpha: 0.06)
                            : Colors.black.withValues(alpha: 0.04),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Text(m, style: const TextStyle(fontSize: 11)),
                    ),
                  )
                  .toList(),
            ),
          ],
          const SizedBox(height: 16),
        ]);
      }
    }

    // Real Estate
    if (listing.realEstateDetails != null &&
        listing.category == MarketplaceCategory.realEstate) {
      final r = listing.realEstateDetails!;
      // Support both old keys (sqft, propertyAddress, type) and seeder keys
      final purpose = r['listingPurpose'] ?? r['type'];
      final area = r['squareFootage'] ?? r['sqft'];
      final address = r['address'] ?? r['propertyAddress'];
      final propSpecs = <Widget>[
        if (_hasValue(purpose))
          _detailItem('Type', _formatRealEstatePurpose(purpose.toString()), isDark),
        if (_hasValue(r['bedrooms']))
          _detailItem('Beds', r['bedrooms'].toString().trim(), isDark),
        if (_hasValue(r['bathrooms']))
          _detailItem('Baths', r['bathrooms'].toString().trim(), isDark),
        if (_hasValue(area))
          _detailItem('Area', '${area.toString().trim()} sqft', isDark),
        if (_hasValue(address))
          _detailItem('Location', address.toString().trim(), isDark),
      ];
      if (propSpecs.isNotEmpty) {
        widgets.addAll([
          _buildSection('Property Details', theme),
          const SizedBox(height: 8),
          _buildDetailGrid(propSpecs),
          const SizedBox(height: 16),
        ]);
      }
    }

    // Electronics
    if (listing.electronicsDetails != null &&
        listing.category == MarketplaceCategory.electronics) {
      final e = listing.electronicsDetails!;
      final deviceSpecs = <Widget>[
        if (_hasValue(e['brand']))
          _detailItem('Brand', e['brand'].toString().trim(), isDark),
        if (_hasValue(e['model']))
          _detailItem('Model', e['model'].toString().trim(), isDark),
        if (_hasValue(e['storage']))
          _detailItem('Specs', e['storage'].toString().trim(), isDark),
      ];
      if (deviceSpecs.isNotEmpty) {
        widgets.addAll([
          _buildSection('Device Details', theme),
          const SizedBox(height: 8),
          _buildDetailGrid(deviceSpecs),
          const SizedBox(height: 16),
        ]);
      }
    }

    // Service
    if (listing.serviceDetails != null &&
        listing.listingType == ListingType.service) {
      final s = listing.serviceDetails!;
      // Support both old key (experience) and seeder key (yearsExperience)
      final experience = s['yearsExperience'] ?? s['experience'];
      final serviceSpecs = <Widget>[
        if (_hasValue(experience))
          _detailItem(
            'Experience',
            _formatServiceExperience(experience.toString()),
            isDark,
          ),
        if (_hasValue(s['serviceArea']))
          _detailItem('Area', s['serviceArea'].toString().trim(), isDark),
        if (_hasValue(s['availability']))
          _detailItem('Available', s['availability'].toString().trim(), isDark),
      ];
      if (serviceSpecs.isNotEmpty) {
        widgets.addAll([
          _buildSection('Service Details', theme),
          const SizedBox(height: 8),
          _buildDetailGrid(serviceSpecs),
          const SizedBox(height: 16),
        ]);
      }
    }

    // Job
    if (listing.jobDetails != null && listing.listingType == ListingType.job) {
      final j = listing.jobDetails!;
      final jobSpecs = <Widget>[
        if (_hasValue(j['companyName']))
          _detailItem('Company', j['companyName'].toString().trim(), isDark),
        if (_hasValue(j['employmentType']))
          _detailItem('Type', j['employmentType'].toString().trim(), isDark),
        if (_hasValue(j['salaryRange']))
          _detailItem('Salary', j['salaryRange'].toString().trim(), isDark),
        if (_hasValue(j['experienceLevel']))
          _detailItem(
            'Experience',
            j['experienceLevel'].toString().trim(),
            isDark,
          ),
        if (_hasValue(j['workMode']))
          _detailItem('Work Mode', j['workMode'].toString().trim(), isDark),
        if (_hasValue(j['applicationDeadline']))
          _detailItem(
            'Deadline',
            _formatDeadline(j['applicationDeadline'].toString()),
            isDark,
          ),
        if (_hasValue(j['visaSponsorship']))
          _detailItem(
            'Visa Sponsor',
            _formatVisaSponsorship(j['visaSponsorship']),
            isDark,
          ),
      ];
      if (jobSpecs.isNotEmpty) {
        widgets.addAll([
          _buildSection('Job Details', theme),
          const SizedBox(height: 8),
          _buildDetailGrid(jobSpecs),
          const SizedBox(height: 16),
        ]);
      }
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: widgets,
    );
  }

  Widget _buildDetailGrid(List<Widget> items) {
    return Wrap(spacing: 8, runSpacing: 8, children: items);
  }

  Widget _detailItem(String label, String value, bool isDark) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: isDark
            ? Colors.white.withValues(alpha: 0.03)
            : Colors.black.withValues(alpha: 0.02),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            label,
            style: TextStyle(
              fontSize: 10,
              color: isDark
                  ? Colors.white.withValues(alpha: 0.4)
                  : Colors.black.withValues(alpha: 0.4),
            ),
          ),
          const SizedBox(height: 2),
          Text(
            value,
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w600,
              color: isDark
                  ? Colors.white.withValues(alpha: 0.8)
                  : Colors.black.withValues(alpha: 0.8),
            ),
          ),
        ],
      ),
    );
  }

  // ─── Seller / Poster Card (Organizer-style) ─────────────────────────
  Widget _buildSellerCard(
    MarketplaceListing listing,
    ThemeData theme,
    bool isDark,
  ) {
    final userId = ref.read(authRepositoryProvider).currentUser?.uid;
    final isOwner = listing.sellerId == userId;

    // Fetch live profile for the seller with synchronous cache fallback (0ms)
    final sellerProfileAsync = ref.watch(
      userProfileByIdProvider(listing.sellerId),
    );
    final profile =
        sellerProfileAsync.asData?.value ??
        ref.read(profileRepositoryProvider).getCachedProfile(listing.sellerId);

    // Label based on listing type
    final roleLabel = listing.listingType == ListingType.job
        ? 'Posted by'
        : listing.listingType == ListingType.service
        ? 'Offered by'
        : 'Sold by';

    final displayName =
        listing.orgName ??
        (profile != null
            ? '${profile.firstName} ${profile.lastName}'
            : listing.sellerName);
    final photoUrl =
        (profile != null && profile.profileImage.isNotEmpty)
        ? profile.profileImage
        : listing.sellerPhoto;
    final city =
        (profile?.hostLocation.city?.isNotEmpty == true)
        ? profile!.hostLocation.city!
        : listing.sellerCity;

    return InkWell(
      onTap: () => context.push('/profile/${listing.sellerId}'),
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: theme.colorScheme.surfaceContainerHighest.withValues(
            alpha: 0.2,
          ),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(
          children: [
            // Avatar
            CircleAvatar(
              radius: 20,
              backgroundImage: photoUrl != null && photoUrl.isNotEmpty
                  ? CachedNetworkImageProvider(photoUrl)
                  : null,
              backgroundColor: isDark
                  ? Colors.white.withValues(alpha: 0.06)
                  : Colors.black.withValues(alpha: 0.04),
              child: (photoUrl == null || photoUrl.isEmpty)
                  ? Icon(
                      LucideIcons.user,
                      size: 18,
                      color: theme.colorScheme.onSurface.withValues(
                        alpha: 0.5,
                      ),
                    )
                  : null,
            ),
            const SizedBox(width: 12),
            // Name + role label
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    roleLabel,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: theme.colorScheme.primary,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          displayName,
                          style: theme.textTheme.titleSmall?.copyWith(
                            fontWeight: FontWeight.bold,
                          ),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      const SizedBox(width: 4),
                      const Icon(
                        Icons.verified,
                        size: 14,
                        color: AppTheme.info,
                      ),
                    ],
                  ),
                  if (city != null && city.isNotEmpty) ...[
                    const SizedBox(height: 1),
                    Row(
                      children: [
                        Icon(
                          LucideIcons.mapPin,
                          size: 10,
                          color: theme.hintColor,
                        ),
                        const SizedBox(width: 3),
                        Text(
                          city,
                          style: TextStyle(
                            fontSize: 11,
                            color: theme.hintColor,
                          ),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
            // Quick action button (only for non-owners): In-app listing chat
            if (!isOwner)
              IconButton(
                icon: _isOpeningChat
                    ? SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: theme.colorScheme.primary,
                        ),
                      )
                    : Icon(
                        LucideIcons.messageCircle,
                        size: 18,
                        color: theme.colorScheme.primary,
                      ),
                tooltip: '${_categoryLabel(listing)} Chat',
                visualDensity: VisualDensity.compact,
                onPressed: _isOpeningChat
                    ? null
                    : () => _openListingChat(listing),
              ),
            if (isOwner)
              Icon(
                LucideIcons.chevronRight,
                size: 16,
                color: theme.hintColor,
              ),
          ],
        ),
      ),
    );
  }

  // ─── Chips & Badges ───────────────────────────────────────────────────
  Widget _buildIconChip(
    IconData? icon,
    String label,
    bool isDark, {
    Color? color,
  }) {
    final chipColor = color ?? (isDark ? Colors.white70 : Colors.black54);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: (color ?? Colors.grey).withValues(alpha: isDark ? 0.15 : 0.08),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 12, color: chipColor),
            const SizedBox(width: 4),
          ],
          Text(
            label,
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w500,
              color: chipColor,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSection(String title, ThemeData theme) {
    return Text(
      title,
      style: TextStyle(
        fontSize: 14,
        fontWeight: FontWeight.w700,
        color: theme.colorScheme.onSurface.withValues(alpha: 0.7),
      ),
    );
  }

  Widget _buildStat(IconData icon, String value, ThemeData theme) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 14, color: theme.hintColor),
        const SizedBox(width: 4),
        Text(value, style: TextStyle(fontSize: 12, color: theme.hintColor)),
      ],
    );
  }

  Widget _buildStatusBadge(MarketplaceListing listing, ThemeData theme) {
    Color color;
    String label;
    IconData statusIcon;
    switch (listing.status) {
      case ListingStatus.sold:
        color = AppTheme.success;
        label = listing.listingType == ListingType.job
            ? 'Filled'
            : listing.listingType == ListingType.service
            ? 'Booked'
            : 'Sold';
        statusIcon = LucideIcons.checkCircle;
        break;
      case ListingStatus.paused:
        color = AppTheme.warning;
        label = 'Paused';
        statusIcon = LucideIcons.pauseCircle;
        break;
      case ListingStatus.expired:
        color = AppTheme.error;
        label = 'Expired';
        statusIcon = LucideIcons.clock;
        break;
      case ListingStatus.flagged:
        color = AppTheme.error;
        label = 'Flagged';
        statusIcon = LucideIcons.flag;
        break;
      default:
        color = AppTheme.info;
        label = listing.status;
        statusIcon = LucideIcons.info;
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(statusIcon, size: 16, color: color),
            const SizedBox(width: 6),
            Text(
              label,
              style: TextStyle(
                fontWeight: FontWeight.w600,
                color: color,
                fontSize: 13,
              ),
            ),
          ],
        ),
      ),
    );
  }

  IconData _deliveryIcon(String d) {
    switch (d) {
      case 'pickup':
        return LucideIcons.mapPin;
      case 'delivery':
        return LucideIcons.truck;
      case 'shipping':
        return LucideIcons.package;
      case 'digital':
        return LucideIcons.monitor;
      default:
        return LucideIcons.package;
    }
  }

  void _openFullScreenViewer(List<String> images, int index) {
    Navigator.of(context).push(
      PageRouteBuilder(
        opaque: false,
        pageBuilder: (_, _, _) =>
            _FullScreenImageViewer(images: images, initialIndex: index),
        transitionsBuilder: (_, anim, _, child) {
          return FadeTransition(opacity: anim, child: child);
        },
      ),
    );
  }

  // ─── Actions ──────────────────────────────────────────────────────────
  void _toggleSave(MarketplaceListing listing) async {
    final user = ref.read(authRepositoryProvider).currentUser;
    if (user == null) return;
    final repo = ref.read(marketplaceRepositoryProvider);

    final nextSaved = !_isSaved;
    setState(() => _isSaved = nextSaved);

    try {
      if (nextSaved) {
        await Future.wait([
          repo.saveListing(listing.id, user.uid),
          repo.saveListingToUser(listing.id, user.uid),
        ]);
      } else {
        await Future.wait([
          repo.unsaveListing(listing.id, user.uid),
          repo.unsaveListingFromUser(listing.id, user.uid),
        ]);
      }
    } catch (e) {
      if (mounted) {
        setState(() => _isSaved = !nextSaved);
      }
    }
  }

  /// Determine the seller role based on the listing type and category
  String _getSellerRole(MarketplaceListing listing) {
    if (listing.listingType == ListingType.job ||
        MarketplaceCategory.jobCategories.contains(listing.category)) {
      return 'Employer';
    } else if (listing.listingType == ListingType.service ||
        MarketplaceCategory.serviceCategories.contains(listing.category)) {
      return 'Provider';
    } else {
      return 'Seller';
    }
  }

  /// Determine the listing type (product, service, job) from listing
  String _getListingType(MarketplaceListing listing) {
    if (listing.listingType == ListingType.job ||
        MarketplaceCategory.jobCategories.contains(listing.category)) {
      return ListingType.job;
    } else if (listing.listingType == ListingType.service ||
        MarketplaceCategory.serviceCategories.contains(listing.category)) {
      return ListingType.service;
    } else {
      return ListingType.product;
    }
  }

  /// Ensure the listing chat exists and is cached in memory
  Future<Chat?> _ensureListingChat(MarketplaceListing listing) async {
    final chatRepo = ref.read(chatRepositoryProvider);
    final cached = _listingChat ?? chatRepo.getCachedListingChat(listing.id);
    if (cached != null) {
      _listingChat = cached;
      return cached;
    }
    final sellerRole = _getSellerRole(listing);
    final listingType = _getListingType(listing);
    final chat = await chatRepo.createListingChat(
      otherUserId: listing.sellerId,
      listingId: listing.id,
      listingTitle: listing.title,
      listingType: listingType,
      sellerRole: sellerRole,
      listingImageUrl: listing.images.isNotEmpty ? listing.images.first : null,
    );
    if (chat != null) {
      _listingChat = chat;
    }
    return chat;
  }

  /// Open the listing-specific in-app chat
  Future<void> _openListingChat(MarketplaceListing listing) async {
    final user = ref.read(authRepositoryProvider).currentUser;
    if (user == null || !mounted) return;

    final sellerRole = _getSellerRole(listing);
    final listingType = _getListingType(listing);
    await _navigateToListingChat(listing, sellerRole, listingType);
  }

  /// Creates (or retrieves) a listing-specific chat and navigates to it
  Future<void> _navigateToListingChat(
    MarketplaceListing listing,
    String sellerRole,
    String listingType,
  ) async {
    // 1. Instant 0ms synchronous navigation if already pre-warmed / cached
    final chatRepo = ref.read(chatRepositoryProvider);
    final fastChat = _listingChat ?? chatRepo.getCachedListingChat(listing.id);
    if (fastChat != null) {
      _listingChat = fastChat;
      context.push('/chats/${fastChat.id}');
      return;
    }

    if (_isOpeningChat) return;
    setState(() => _isOpeningChat = true);

    try {
      final chat = await (_listingChatFuture ?? _ensureListingChat(listing));

      if (!mounted) return;
      setState(() => _isOpeningChat = false);

      if (chat != null) {
        debugPrint('✅ [Marketplace] Navigating to listing chat: ${chat.id}');
        context.push('/chats/${chat.id}');
      } else {
        debugPrint(
          '⚠️ [Marketplace] Chat creation returned null, falling back to direct DM',
        );
        context.push('/chat/direct/${listing.sellerId}');
      }
    } catch (e) {
      debugPrint(
        '❌ [Marketplace] Chat creation error: $e — falling back to direct DM',
      );
      if (!mounted) return;
      setState(() => _isOpeningChat = false);
      context.push('/chat/direct/${listing.sellerId}');
    }
  }

  void _onMenuAction(String action, MarketplaceListing listing) async {
    final repo = ref.read(marketplaceRepositoryProvider);

    switch (action) {
      case 'edit':
        final result = await context.push(
          '/marketplace/create',
          extra: listing,
        );
        if (!mounted) return;
        final cached = repo.getCachedListing(widget.listingId);
        if (result is MarketplaceListing) {
          setState(() => _listing = cached ?? result);
        } else if (cached != null) {
          setState(() => _listing = cached);
        }
        break;
      case 'pause':
        final paused = listing.copyWith(status: ListingStatus.paused);
        setState(() => _listing = paused);
        repo.cacheListing(paused);
        final roleLabel = listing.listingType == ListingType.job
            ? 'employer'
            : listing.listingType == ListingType.service
            ? 'provider'
            : 'seller';
        unawaited(() async {
          await repo.updateListingStatus(listing.id, ListingStatus.paused);
          await _notifyShopChatStatus(
            listing,
            '${_categoryLabel(listing)} paused by $roleLabel',
          );
        }());
        break;
      case 'activate':
        final active = listing.copyWith(status: ListingStatus.active);
        setState(() => _listing = active);
        repo.cacheListing(active);
        unawaited(() async {
          await repo.updateListingStatus(listing.id, ListingStatus.active);
          await _notifyShopChatStatus(
            listing,
            '${_categoryLabel(listing)} is now available again',
          );
        }());
        break;
      case 'sold':
        final sold = listing.copyWith(status: ListingStatus.sold);
        setState(() => _listing = sold);
        repo.cacheListing(sold);
        unawaited(() async {
          await repo.updateListingStatus(listing.id, ListingStatus.sold);
          await _notifyShopChatStatus(
            listing,
            listing.listingType == ListingType.job
                ? 'Job marked as Filled'
                : listing.listingType == ListingType.service
                ? 'Service marked as Booked'
                : '${_categoryLabel(listing)} marked as Sold',
          );
        }());
        break;
      case 'delete':
        final confirmed = await showDialog<bool>(
          context: context,
          builder: (ctx) => BackdropFilter(
            filter: ImageFilter.blur(sigmaX: 10, sigmaY: 10),
            child: AlertDialog(
              insetPadding: const EdgeInsets.symmetric(
                horizontal: 8,
                vertical: 24,
              ),
              title: Text('Delete ${_categoryLabel(listing)}?'),
              content: const Text('This action cannot be undone.'),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(ctx, false),
                  child: const Text('Cancel'),
                ),
                TextButton(
                  onPressed: () => Navigator.pop(ctx, true),
                  child: const Text(
                    'Delete',
                    style: TextStyle(color: AppTheme.error),
                  ),
                ),
              ],
            ),
          ),
        );
        if (confirmed == true && mounted) {
          repo.removeCachedListing(listing.id);
          context.pop();
          unawaited(repo.deleteListing(listing.id));
        }
    }
  }

  /// Post a system status update in the listing's Shop Chat when status changes
  Future<void> _notifyShopChatStatus(
    MarketplaceListing listing,
    String statusMessage,
  ) async {
    try {
      final chatRepo = ref.read(chatRepositoryProvider);
      final chatId = await chatRepo.getExistingListingChat(listing.id);
      if (chatId != null) {
        final chat = await chatRepo.getChat(chatId);
        await chatRepo.sendTextMessage(
          chatId,
          statusMessage,
          type: 'system',
          participants: chat?.participants,
        );
      }
    } catch (e) {
      debugPrint('⚠️ [Marketplace] Could not post shop status update: $e');
    }
  }

  void _reportListing(MarketplaceListing listing) {
    showDialog(
      context: context,
      builder: (ctx) {
        final reasonController = TextEditingController();
        return BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 10, sigmaY: 10),
          child: AlertDialog(
            insetPadding: const EdgeInsets.symmetric(
              horizontal: 8,
              vertical: 24,
            ),
            title: Text('Report ${_categoryLabel(listing)}'),
            content: TextField(
              controller: reasonController,
              decoration: const InputDecoration(
                hintText: 'Why are you reporting this?',
                border: InputBorder.none,
              ),
              maxLines: 3,
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Cancel'),
              ),
              TextButton(
                onPressed: () {
                  final reason = reasonController.text;
                  final messenger = ScaffoldMessenger.of(context);
                  final user = ref.read(authRepositoryProvider).currentUser;
                  final repo = ref.read(marketplaceRepositoryProvider);
                  if (ctx.mounted) {
                    Navigator.pop(ctx);
                  }
                  messenger.showSnackBar(
                    const SnackBar(content: Text('Report submitted')),
                  );
                  if (user != null) {
                    unawaited(
                      repo.reportListing(
                        listing.id,
                        user.uid,
                        reason,
                        sellerId: listing.sellerId,
                      ),
                    );
                  }
                },
                child: const Text(
                  'Submit',
                  style: TextStyle(color: AppTheme.error),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

// ─── Fullscreen Image Viewer ──────────────────────────────────────────────
class _FullScreenImageViewer extends StatefulWidget {
  final List<String> images;
  final int initialIndex;

  const _FullScreenImageViewer({
    required this.images,
    required this.initialIndex,
  });

  @override
  State<_FullScreenImageViewer> createState() => _FullScreenImageViewerState();
}

class _FullScreenImageViewerState extends State<_FullScreenImageViewer> {
  late PageController _pageController;
  late int _currentIndex;

  @override
  void initState() {
    super.initState();
    _currentIndex = widget.initialIndex;
    _pageController = PageController(initialPage: widget.initialIndex);
  }

  @override
  void dispose() {
    _pageController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(
        children: [
          // Swipeable fullscreen images with pinch-to-zoom
          PageView.builder(
            controller: _pageController,
            itemCount: widget.images.length,
            onPageChanged: (i) => setState(() => _currentIndex = i),
            itemBuilder: (_, i) => Center(
              child: InteractiveViewer(
                minScale: 0.5,
                maxScale: 4.0,
                child: CachedNetworkImage(
                  imageUrl: widget.images[i],
                  fit: BoxFit.contain,
                  width: double.infinity,
                  placeholder: (_, _) => const Center(
                    child: CircularProgressIndicator(
                      color: AppTheme.accent,
                      strokeWidth: 2,
                    ),
                  ),
                  errorWidget: (_, _, _) => const Icon(
                    Icons.broken_image,
                    color: Colors.white38,
                    size: 48,
                  ),
                ),
              ),
            ),
          ),

          // Close button
          Positioned(
            top: MediaQuery.of(context).padding.top + 8,
            right: 12,
            child: GestureDetector(
              onTap: () => Navigator.pop(context),
              child: Container(
                padding: const EdgeInsets.all(8),
                decoration: const BoxDecoration(
                  color: Colors.black54,
                  shape: BoxShape.circle,
                ),
                child: const Icon(Icons.close, color: Colors.white, size: 22),
              ),
            ),
          ),

          // Page indicator
          if (widget.images.length > 1)
            Positioned(
              bottom: MediaQuery.of(context).padding.bottom + 24,
              left: 0,
              right: 0,
              child: Column(
                children: [
                  Text(
                    '${_currentIndex + 1} / ${widget.images.length}',
                    style: const TextStyle(
                      color: Colors.white70,
                      fontSize: 13,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: List.generate(
                      widget.images.length,
                      (i) => AnimatedContainer(
                        duration: const Duration(milliseconds: 200),
                        margin: const EdgeInsets.symmetric(horizontal: 3),
                        width: _currentIndex == i ? 20 : 6,
                        height: 6,
                        decoration: BoxDecoration(
                          color: _currentIndex == i
                              ? Colors.white
                              : Colors.white38,
                          borderRadius: BorderRadius.circular(3),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

