from zoneinfo import ZoneInfo

DEFAULT_TIMEZONE = "Asia/Bangkok"


def user_tz(user) -> ZoneInfo:
    """The user's timezone. There is no per-user setting yet, so everyone gets the default."""
    return ZoneInfo(DEFAULT_TIMEZONE)
