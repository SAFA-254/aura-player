package io.github.safa254.aura

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context

/** Маленький виджет 1×1: обложка и кнопка ▶ (вся логика — в AuraWidget). */
class AuraWidgetTiny : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, manager: AppWidgetManager, ids: IntArray) {
        AuraWidget.render(ctx)
        AuraWidget.refreshAsync(ctx)
    }
}

/** Виджет 2×1: заряд наушников. */
class AuraWidgetBattery : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, manager: AppWidgetManager, ids: IntArray) = AuraWidget.render(ctx)
}
