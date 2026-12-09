from django.conf import settings
from django.db import models
from django.db.models.signals import post_delete
from django.dispatch import receiver


class Complaint(models.Model):
    STATUS_CHOICES = [
        ('PENDING', 'Pending'),
        ('IN_PROGRESS', 'In Progress'),
        ('RESOLVED', 'Resolved'),
        ('REJECTED', 'Rejected'),
    ]

    title = models.CharField(max_length=200)
    description = models.TextField()
    category = models.CharField(max_length=100)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING')
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    created_at = models.DateTimeField(auto_now_add=True)
    location = models.CharField(max_length=255, blank=True, null=True)
    image = models.ImageField(upload_to='complaints_images/', blank=True, null=True)

    def __str__(self):
        return self.title


@receiver(post_delete, sender=Complaint)
def delete_complaint_image_on_delete(sender, instance, **kwargs):
    """Remove uploaded image file when a Complaint is deleted."""
    if instance.image:
        instance.image.delete(save=False)
