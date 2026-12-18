import { followReviews, ratingText, reviewCard } from './review-ui.js';

const section = document.getElementById('home-reviews');
const list = document.getElementById('home-review-list');
const rating = document.getElementById('home-rating');
let latest;
function render(page) {
  latest = page;
  section.hidden = !page.reviews.length;
  rating.textContent = page.summary?.count ? ratingText(page.summary) : '';
  list.replaceChildren(...page.reviews.slice(0, 3).map(review => reviewCard(review, 'preview')));
}

followReviews(render, review => {
  if (!latest || latest.reviews.some(item => item.id === review.id)) return;
  const { average, count } = latest.summary;
  render({
    reviews: [review, ...latest.reviews.slice(0, 2)],
    summary: { average: (count * average + review.rating) / (count + 1), count: count + 1 }
  });
});
