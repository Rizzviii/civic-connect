from django.conf import settings
from django.db import models


class Activity(models.Model):
    title = models.CharField(max_length=200)
    description = models.TextField()
    date = models.DateTimeField()
    location = models.CharField(max_length=255, blank=True, default='')
    participants = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        related_name='volunteer_activities',
        blank=True,
    )

    def __str__(self):
        return self.title
