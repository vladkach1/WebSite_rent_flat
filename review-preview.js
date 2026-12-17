async function showLatestReviews() {
  try {
    const response = await fetch('api/reviews', { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return;
    const { reviews } = await response.json();
    if (!reviews.length) return;

    const list = document.getElementById('home-review-list');
    for (const review of reviews.slice(0, 3)) {
      const article = document.createElement('article');
      article.className = 'surface review';
      const header = document.createElement('div');
      header.className = 'review-header';
      const author = document.createElement('h3');
      author.className = 'review-author';
      author.textContent = review.author;
      const rating = document.createElement('span');
      rating.className = 'review-rating';
      rating.setAttribute('role', 'img');
      rating.setAttribute('aria-label', `Оценка: ${review.rating} из 5`);
      rating.textContent = '★'.repeat(review.rating) + '☆'.repeat(5 - review.rating);
      header.append(author, rating);
      const content = document.createElement('p');
      content.className = 'review-content';
      content.textContent = review.content;
      article.append(header, content);
      list.append(article);
    }

    document.getElementById('home-reviews').hidden = false;
  } catch {
    // Booking remains available even if the review feed is offline.
  }
}

showLatestReviews();
