from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import (
    BudgetViewSet,
    CategoryViewSet,
    ChangeLogViewSet,
    RecurringRuleViewSet,
    SummaryView,
    TransactionViewSet,
)

router = SimpleRouter()
router.register("categories", CategoryViewSet, basename="finance-category")
router.register("transactions", TransactionViewSet, basename="finance-transaction")
router.register("budgets", BudgetViewSet, basename="finance-budget")
router.register("recurring", RecurringRuleViewSet, basename="finance-recurring")
router.register("changes", ChangeLogViewSet, basename="finance-change")

urlpatterns = [
    path("summary/", SummaryView.as_view(), name="finance-summary"),
    *router.urls,
]
