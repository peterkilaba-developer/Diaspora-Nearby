import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:diaspora_nearby/features/marketplace/utils/currency_helper.dart';

/// A reusable widget that displays a price in:
/// 1. The seller/lister's local currency (or buyer/viewer's host currency when [preferViewerPrimary] is true)
/// 2. The converted local/host currency (when currencies differ)
class CurrencyPriceDisplay extends ConsumerStatefulWidget {
  const CurrencyPriceDisplay({
    super.key,
    required this.amount,
    required this.sellerCountryCode,
    required this.viewerCountryCode,
    this.priceSuffix,
    this.primaryStyle,
    this.secondaryStyle,
    this.primaryColor,
    this.showToggle = true,
    this.compact = false,
    this.preferViewerPrimary = false,
    this.crossAxisAlignment = CrossAxisAlignment.start,
  });

  final double amount;
  final String? sellerCountryCode;
  final String? viewerCountryCode;
  final String? priceSuffix;
  final TextStyle? primaryStyle;
  final TextStyle? secondaryStyle;
  final Color? primaryColor;
  final bool showToggle;
  final bool compact;
  final bool preferViewerPrimary;
  final CrossAxisAlignment crossAxisAlignment;

  @override
  ConsumerState<CurrencyPriceDisplay> createState() =>
      _CurrencyPriceDisplayState();
}

class _CurrencyPriceDisplayState extends ConsumerState<CurrencyPriceDisplay> {
  int _modeIndex = 0;

  bool get _sameCurrency =>
      widget.viewerCountryCode == null ||
      CurrencyHelper.isSameCurrency(
        widget.sellerCountryCode,
        widget.viewerCountryCode,
      );

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final isDark = theme.brightness == Brightness.dark;
    final suffix = widget.priceSuffix ?? '';

    final sellerFiatRaw =
        '${CurrencyHelper.formatLocalPrice(widget.amount, widget.sellerCountryCode)}$suffix';
    final viewerFiatRaw = widget.viewerCountryCode != null
        ? '${CurrencyHelper.formatConvertedPrice(widget.amount, widget.sellerCountryCode, widget.viewerCountryCode)}$suffix'
        : sellerFiatRaw;

    final useViewerFirst =
        widget.preferViewerPrimary && widget.viewerCountryCode != null;

    final primaryText = useViewerFirst ? viewerFiatRaw : sellerFiatRaw;
    final convertedText = useViewerFirst
        ? '≈ $sellerFiatRaw'
        : '≈ $viewerFiatRaw';

    final defaultPrimary = TextStyle(
      fontSize: widget.compact ? 14 : 15,
      fontWeight: FontWeight.bold,
      color: widget.primaryColor ?? theme.colorScheme.primary,
    );

    final defaultSecondary = TextStyle(
      fontSize: widget.compact ? 11 : 12,
      fontWeight: FontWeight.w500,
      color: isDark
          ? Colors.white.withValues(alpha: 0.6)
          : Colors.black.withValues(alpha: 0.55),
    );

    final modes = _sameCurrency
        ? <String>[primaryText]
        : <String>[primaryText, convertedText];

    final activeIdx = _modeIndex % modes.length;

    if (widget.showToggle) {
      if (modes.length == 1) {
        return Text(
          modes.first,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: widget.primaryStyle ?? defaultPrimary,
        );
      }
      return GestureDetector(
        onTap: () =>
            setState(() => _modeIndex = (_modeIndex + 1) % modes.length),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 200),
                child: Text(
                  modes[activeIdx],
                  key: ValueKey(activeIdx),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: widget.primaryStyle ?? defaultPrimary,
                ),
              ),
            ),
            const SizedBox(width: 4),
            Icon(
              Icons.swap_horiz_rounded,
              size: widget.compact ? 14 : 16,
              color: isDark
                  ? Colors.white.withValues(alpha: 0.35)
                  : Colors.black.withValues(alpha: 0.25),
            ),
          ],
        ),
      );
    }

    final subParts = <String>[if (!_sameCurrency) convertedText];

    return Column(
      crossAxisAlignment: widget.crossAxisAlignment,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          primaryText,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: widget.primaryStyle ?? defaultPrimary,
        ),
        for (final part in subParts) ...[
          SizedBox(height: widget.compact ? 1 : 2),
          Text(
            part,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: widget.secondaryStyle ?? defaultSecondary,
          ),
        ],
      ],
    );
  }
}
