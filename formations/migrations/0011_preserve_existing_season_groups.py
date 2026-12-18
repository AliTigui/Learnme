from django.db import migrations


def populate_groups(apps, schema_editor):
    Season = apps.get_model("formations", "Season")
    Group = apps.get_model("formations", "SeasonGroup")
    Enrollment = apps.get_model("formations", "Enrollment")
    Session = apps.get_model("formations", "ClassSession")
    Certificate = apps.get_model("formations", "Certificate")
    database = schema_editor.connection.alias
    for season in Season.objects.using(database).all().iterator():
        group = Group.objects.using(database).create(
            season_id=season.pk, name="Group 1", capacity=season.capacity,
            status={"STARTED": "ACTIVE", "COMPLETED": "COMPLETED", "CANCELLED": "CANCELLED"}.get(season.status, "OPEN"),
        )
        Enrollment.objects.using(database).filter(season_id=season.pk).update(group_id=group.pk)
        Session.objects.using(database).filter(season_id=season.pk).update(group_id=group.pk)
    for enrollment in Enrollment.objects.using(database).filter(status="COMPLETED").select_related(
        "student__user", "season__formation", "season__program", "group"
    ).iterator():
        user = enrollment.student.user
        target = enrollment.season.formation or enrollment.season.program
        Certificate.objects.using(database).create(
            enrollment_id=enrollment.pk,
            student_name=f"{user.first_name} {user.last_name}".strip() or user.username,
            course_title=target.title, season_name=enrollment.season.name,
            group_name=enrollment.group.name, starts_on=enrollment.season.starts_on,
            ends_on=enrollment.season.ends_on, issued_at=enrollment.updated_at,
        )


class Migration(migrations.Migration):
    dependencies = [("formations", "0010_season_groups_and_certificates")]
    operations = [migrations.RunPython(populate_groups, migrations.RunPython.noop)]
