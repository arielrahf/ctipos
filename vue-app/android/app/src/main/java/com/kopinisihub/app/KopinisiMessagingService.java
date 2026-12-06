package com.kopinisihub.app;

import android.app.NotificationManager;
import android.content.Context;
import android.service.notification.StatusBarNotification;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

public class KopinisiMessagingService extends MessagingService {
    @Override
    public void onMessageReceived(RemoteMessage remoteMessage) {
        String action = remoteMessage.getData().get("action");
        String ticketId = remoteMessage.getData().get("preparation_order_id");
        if ("cancel_preparation_order".equals(action) && ticketId != null) {
            dismissPreparationOrderNotification(
                ticketId,
                remoteMessage.getData().get("previous_notification_tag")
            );
        }
        super.onMessageReceived(remoteMessage);
    }

    private void dismissPreparationOrderNotification(
        String ticketId,
        String previousNotificationTag
    ) {
        NotificationManager notificationManager =
            (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (notificationManager == null) return;

        String expectedTag = "preparation-order:" + ticketId;
        for (StatusBarNotification notification : notificationManager.getActiveNotifications()) {
            if (
                expectedTag.equals(notification.getTag()) ||
                previousNotificationTag != null &&
                    previousNotificationTag.equals(notification.getTag())
            ) {
                notificationManager.cancel(notification.getTag(), notification.getId());
            }
        }
    }
}
