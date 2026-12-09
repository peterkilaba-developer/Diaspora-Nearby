import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Lightweight pass-through wrapper preserved for source compatibility.
class ExplorationTracked extends ConsumerWidget {
  final String actionId;
  final Widget child;
  final VoidCallback? onTap;
  final bool enabled;

  const ExplorationTracked({
    super.key,
    required this.actionId,
    required this.child,
    this.onTap,
    this.enabled = true,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!enabled || onTap == null) return child;
    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.translucent,
      child: child,
    );
  }
}

/// Returns the original callback without displaying points/wallet popups.
VoidCallback trackExplorationCallback(
  WidgetRef ref,
  BuildContext context,
  String actionId,
  VoidCallback? originalOnTap,
) {
  return () {
    originalOnTap?.call();
  };
}

/// Intentionally a no-op so consumer navigation never pops up points/wallet toasts.
void showExplorationRewardToast(
  BuildContext context, {
  String? message,
  int points = 10,
}) {}
